import { Component, OnDestroy, computed, signal } from '@angular/core';

interface GoogleCalendarEvent {
  readonly id: string;
  readonly summary?: string;
  readonly location?: string;
  readonly status?: string;
  readonly start?: {
    readonly date?: string;
    readonly dateTime?: string;
  };
  readonly end?: {
    readonly date?: string;
    readonly dateTime?: string;
  };
}

interface CalendarEvent {
  readonly id: string;
  readonly title: string;
  readonly date: Date;
  readonly endDate: Date;
  readonly location?: string;
  readonly allDay: boolean;
  readonly firstDay: string;
  readonly lastDay: string;
}

interface CalendarDay {
  readonly key: string;
  readonly number: number;
  readonly events: readonly CalendarEvent[];
}

@Component({
  selector: 'app-schedule',
  standalone: true,
  imports: [],
  templateUrl: './schedule.html',
  styleUrl: './schedule.scss',
})
export class Schedule implements OnDestroy {

  private readonly googleCalendarId =
    'stminanashvilleit@gmail.com';

  private readonly googleCalendarApiKey =
    'AIzaSyAMw7h-J6dW6vU8Ebz2hwbbSlCvQBUkqHc';

  private readonly timeZone = 'America/Chicago';

  private readonly churchClock = new Intl.DateTimeFormat('en-US', {
    timeZone: this.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  private readonly timeFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: this.timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });

  readonly weekdays = [
    'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'
  ];

  readonly today = signal(this.churchDateKey(new Date()));
  readonly selectedDay = signal(this.today());
  readonly monthKey = computed(() => this.today().slice(0, 7));

  readonly calendarEvents = signal<readonly CalendarEvent[]>([]);
  readonly calendarLoading = signal(true);
  readonly calendarError = signal(false);
  readonly activeEventMenu = signal<string | null>(null);

  readonly monthTitle = computed(() =>
    this.civilDate(this.monthKey() + '-01').toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
  );

  readonly selectedDayTitle = computed(() =>
    this.fullDayLabel(this.selectedDay())
  );

  readonly selectedDayNumber = computed(() =>
    this.civilDate(this.selectedDay()).getUTCDate()
  );

  readonly selectedMonthShort = computed(() =>
    this.civilDate(this.selectedDay()).toLocaleDateString('en-US', {
      month: 'short',
      timeZone: 'UTC',
    })
  );

  readonly calendarDays = computed<readonly (CalendarDay | null)[]>(() => {
    const first = this.civilDate(this.monthKey() + '-01');
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth();

    const numberOfDays = new Date(
      Date.UTC(year, month + 1, 0)
    ).getUTCDate();

    const days: (CalendarDay | null)[] = Array.from(
      { length: first.getUTCDay() },
      () => null
    );

    const events = this.calendarEvents();

    for (let number = 1; number <= numberOfDays; number++) {
      const key =
        this.monthKey() + '-' + String(number).padStart(2, '0');

      days.push({
        key,
        number,
        events: events.filter(
          (event) => key >= event.firstDay && key <= event.lastDay
        ),
      });
    }

    return days;
  });

  readonly selectedEvents = computed(() =>
    this.calendarDays().find(
      (day) => day?.key === this.selectedDay()
    )?.events ?? []
  );

  private refreshTimer?: number;
  private lastRefresh = 0;
  private request?: AbortController;

  private readonly onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      this.refreshCalendar(true);
    }
  };

  constructor() {
    if (typeof window === 'undefined') return;

    this.refreshCalendar(true);

    this.refreshTimer = window.setInterval(() => {
      this.refreshCalendar();
    }, 30_000);

    document.addEventListener(
      'visibilitychange',
      this.onVisibilityChange
    );
  }

  ngOnDestroy(): void {
    this.request?.abort();

    if (typeof window !== 'undefined') {
      window.clearInterval(this.refreshTimer);

      document.removeEventListener(
        'visibilitychange',
        this.onVisibilityChange
      );
    }
  }

  selectDay(day: CalendarDay): void {
    this.selectedDay.set(day.key);
    this.closeAddMenu();
  }

  fullDayLabel(key: string): string {
    return this.civilDate(key).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    });
  }

  dayLabel(day: CalendarDay): string {
    const count = day.events.length;

    return this.fullDayLabel(day.key) +
      (count === 0
        ? ', no events'
        : `, ${count} event${count === 1 ? '' : 's'}`);
  }

  toggleAddMenu(eventId: string): void {
    this.activeEventMenu.update((current) =>
      current === eventId ? null : eventId
    );
  }

  closeAddMenu(): void {
    this.activeEventMenu.set(null);
  }

  retryCalendar(): void {
    this.calendarLoading.set(true);
    this.refreshCalendar(true);
  }

  private refreshCalendar(force = false): void {
    const previousDay = this.today();
    const currentDay = this.churchDateKey(new Date());

    const monthChanged =
      currentDay.slice(0, 7) !== previousDay.slice(0, 7);

    this.today.set(currentDay);

    if (monthChanged || this.selectedDay() === previousDay) {
      this.selectedDay.set(currentDay);
    }

    if (monthChanged) {
      this.calendarEvents.set([]);
      this.calendarLoading.set(true);
      this.closeAddMenu();
    }

    const now = Date.now();

    // Refresh Google Calendar every five minutes.
    if (
      force ||
      monthChanged ||
      now - this.lastRefresh >= 5 * 60_000
    ) {
      this.lastRefresh = now;
      void this.loadCalendarEvents(this.monthKey());
    }
  }

  private async loadCalendarEvents(monthKey: string): Promise<void> {
    this.request?.abort();

    const controller = new AbortController();
    this.request = controller;

    this.calendarError.set(false);

    try {
      const first = this.civilDate(monthKey + '-01');

      const next = new Date(Date.UTC(
        first.getUTCFullYear(),
        first.getUTCMonth() + 1,
        1
      ));

      const calendarId = encodeURIComponent(this.googleCalendarId);

      const params = new URLSearchParams({
        key: this.googleCalendarApiKey,
        timeMin: this.churchMidnight(first).toISOString(),
        timeMax: this.churchMidnight(next).toISOString(),
        timeZone: this.timeZone,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '2500',
      });

      const events: CalendarEvent[] = [];
      let pageToken: string | undefined;

      do {
        if (pageToken) {
          params.set('pageToken', pageToken);
        }

        const response = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events?${params.toString()}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(
            `Calendar request failed: ${response.status}`
          );
        }

        const data = (await response.json()) as {
          items?: GoogleCalendarEvent[];
          nextPageToken?: string;
        };

        for (const item of data.items ?? []) {
          const event = this.toCalendarEvent(item);

          if (event) {
            events.push(event);
          }
        }

        pageToken = data.nextPageToken;

      } while (pageToken);

      if (
        !controller.signal.aborted &&
        monthKey === this.monthKey()
      ) {
        this.calendarEvents.set(events);
      }

    } catch (error) {
      if (!controller.signal.aborted) {
        console.error(
          'Unable to load Google Calendar events:',
          error
        );

        this.calendarError.set(true);
      }

    } finally {
      if (this.request === controller) {
        this.calendarLoading.set(false);
        this.request = undefined;
      }
    }
  }

  private toCalendarEvent(
    item: GoogleCalendarEvent
  ): CalendarEvent | null {

    if (item.status === 'cancelled') return null;

    const allDay =
      !!item.start?.date && !item.start?.dateTime;

    const start = allDay
      ? item.start?.date
      : item.start?.dateTime;

    if (!start) return null;

    const date = allDay
      ? this.civilDate(start)
      : new Date(start);

    if (!Number.isFinite(date.getTime())) return null;

    const end = allDay
      ? item.end?.date
      : item.end?.dateTime;

    let endDate = end
      ? (allDay ? this.civilDate(end) : new Date(end))
      : new Date(NaN);

    if (!Number.isFinite(endDate.getTime()) || endDate <= date) {
      endDate = new Date(
        date.getTime() + (allDay ? 86_400_000 : 3_600_000)
      );
    }

    const lastInstant = new Date(endDate.getTime() - 1);

    return {
      id: item.id,
      title: item.summary || 'Church Event',
      date,
      endDate,
      location: item.location,
      allDay,

      firstDay: allDay
        ? date.toISOString().slice(0, 10)
        : this.churchDateKey(date),

      lastDay: allDay
        ? lastInstant.toISOString().slice(0, 10)
        : this.churchDateKey(lastInstant),
    };
  }

  formatCalendarTime(event: CalendarEvent): string {
    if (event.allDay) return 'All Day';

    const key = this.selectedDay();
    const start = this.timeFormatter.format(event.date);
    const end = this.timeFormatter.format(event.endDate);

    if (event.firstDay === event.lastDay) {
      return `${start} – ${end}`;
    }

    if (key === event.firstDay) return start;
    if (key === event.lastDay) return `Until ${end}`;

    return 'Ongoing';
  }

  googleCalendarUrl(event: CalendarEvent): string {
    const start = this.exportDate(event.date, event.allDay);
    const end = this.exportDate(event.endDate, event.allDay);

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: event.title,
      dates: `${start}/${end}`,
      ctz: this.timeZone,
    });

    if (event.location) {
      params.set('location', event.location);
    }

    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  addToAppleCalendar(event: CalendarEvent): void {
    const dateProperty = event.allDay ? ';VALUE=DATE' : '';

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//St. Mina Nashville//Church Schedule//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',

      'UID:' + this.escapeIcs(event.id + '@stminatn.org'),

      'DTSTAMP:' + this.exportDate(new Date(), false),

      'DTSTART' + dateProperty + ':' +
        this.exportDate(event.date, event.allDay),

      'DTEND' + dateProperty + ':' +
        this.exportDate(event.endDate, event.allDay),

      'SUMMARY:' + this.escapeIcs(event.title),

      ...(event.location
        ? ['LOCATION:' + this.escapeIcs(event.location)]
        : []),

      'END:VEVENT',
      'END:VCALENDAR',
    ];

    const content =
      lines.map((line) => this.foldIcsLine(line)).join('\r\n') +
      '\r\n';

    const blob = new Blob(
      [content],
      { type: 'text/calendar;charset=utf-8' }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');

    link.href = url;
    link.download = 'st-mina-event.ics';

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(
      () => URL.revokeObjectURL(url),
      30_000
    );

    this.closeAddMenu();
  }

  private exportDate(date: Date, allDay: boolean): string {
    const iso = date.toISOString();

    return allDay
      ? iso.slice(0, 10).replace(/-/g, '')
      : iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  private escapeIcs(value: string): string {
    return value
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  private foldIcsLine(line: string): string {
    const encoder = new TextEncoder();
    let result = '';
    let length = 0;

    for (const character of line) {
      const bytes = encoder.encode(character).length;

      if (length + bytes > 75) {
        result += '\r\n ';
        length = 1;
      }

      result += character;
      length += bytes;
    }

    return result;
  }

  private civilDate(key: string): Date {
    return new Date(key + 'T00:00:00Z');
  }

  private churchDateKey(date: Date): string {
    const parts = this.churchClock.formatToParts(date);

    const part = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '';

    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private churchMidnight(civilDate: Date): Date {
    const target = civilDate.getTime();
    let instant = target;

    for (let i = 0; i < 3; i++) {
      const parts = this.churchClock.formatToParts(
        new Date(instant)
      );

      const value = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value);

      const local = Date.UTC(
        value('year'),
        value('month') - 1,
        value('day'),
        value('hour'),
        value('minute'),
        value('second')
      );

      if (local === target) break;

      instant += target - local;
    }

    return new Date(instant);
  }
}
