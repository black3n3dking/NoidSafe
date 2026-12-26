// Our own calendar, to choose one day. It works with a finger, a mouse, the keyboard and a screen reader.
import { choose } from './picker.js';
import { h, icon } from './ui.js';

/** A day is kept as its noon, so that a change to summer time never moves it. */
export const dayFrom = (days, from = new Date()) =>
  new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 12).getTime();

/** How many days from today until that day. */
export const daysUntil = (day, from = new Date()) => Math.round((day - dayFrom(0, from)) / 86_400_000);

const say = (day, how) => new Date(day).toLocaleDateString(undefined, how);
const whole = (day) => say(day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function firstWeekday() {
  try {
    const place = new Intl.Locale(navigator.language);
    return (place.getWeekInfo?.() ?? place.weekInfo).firstDay % 7;
  } catch {
    return 1;
  }
}

/** A field that shows the chosen day and opens the calendar below it. Open at once while nothing is chosen. */
export function dateField({ label, value, min, max, pick }) {
  const face = h('span', {});
  const field = h('button', { type: 'button', class: 'select', 'aria-label': label }, face, icon('down'));
  const box = h('div', { class: 'calendar' });
  const root = h('div', { class: 'date-field' }, field, box);
  const first = firstWeekday();

  let at = value || min; // the day the keyboard is on
  let open = !value;

  const inside = (day) => Math.min(max, Math.max(min, day));
  const move = (day) => {
    at = inside(day);
    draw();
  };

  /** The same day in another month, or the last one there. */
  const months = (n) => {
    const d = new Date(at);
    const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
    return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last), 12).getTime();
  };

  /** The calendar is drawn again, so whoever uses the keyboard goes back to the same button. */
  const turn = (n, words) => {
    move(months(n));
    box.querySelector(`[aria-label="${words}"]`).focus();
  };

  const arrow = (name, words, n) => {
    const edge = new Date(n < 0 ? min : max);
    const d = new Date(at);
    return h(
      'button',
      {
        type: 'button',
        class: 'icon-button',
        'aria-label': words,
        disabled: d.getFullYear() === edge.getFullYear() && d.getMonth() === edge.getMonth(),
        onclick: () => turn(n, words),
      },
      icon(name),
    );
  };

  function draw() {
    face.textContent = value ? whole(value) : 'Select a date';
    field.setAttribute('aria-expanded', String(open));
    box.hidden = !open;
    if (!open) return box.replaceChildren();

    const d = new Date(at);
    const [year, month] = [d.getFullYear(), d.getMonth()];
    const [from, to] = [new Date(min), new Date(max)];
    const blank = (new Date(year, month, 1).getDay() - first + 7) % 7;
    const length = new Date(year, month + 1, 0).getDate();

    const monthList = [...Array(12).keys()]
      .filter((m) => dayFrom(0, new Date(year, m + 1, 0)) >= min && dayFrom(0, new Date(year, m, 1)) <= max)
      .map((m) => [m, say(new Date(year, m, 1, 12), { month: 'short' })]);
    const yearList = Array.from(
      { length: to.getFullYear() - from.getFullYear() + 1 },
      (_, i) => from.getFullYear() + i,
    );

    const monthField = choose(monthList, month, (m) => turn(m - month, 'Month'));
    const yearField = choose(
      yearList.map((y) => [y, String(y)]),
      year,
      (y) => turn((y - year) * 12, 'Year'),
    );
    monthField.setAttribute('aria-label', 'Month');
    yearField.setAttribute('aria-label', 'Year');

    box.replaceChildren(
      h(
        'div',
        { class: 'calendar-head' },
        arrow('left', 'Previous month', -1),
        monthField,
        yearField,
        arrow('right', 'Next month', 1),
      ),
      h(
        'div',
        { class: 'days', role: 'group', 'aria-label': say(at, { month: 'long', year: 'numeric' }) },
        [...Array(7).keys()].map((i) =>
          h('small', { 'aria-hidden': 'true' }, say(new Date(2024, 0, 7 + first + i, 12), { weekday: 'short' })),
        ),
        Array.from({ length: blank }, () => h('span', {})),
        Array.from({ length }, (_, i) => {
          const day = new Date(year, month, i + 1, 12).getTime();
          return h(
            'button',
            {
              type: 'button',
              'aria-label': whole(day),
              'aria-pressed': String(day === value),
              tabindex: day === at ? '0' : '-1',
              disabled: day < min || day > max,
              onclick: () => {
                value = at = day;
                open = false;
                draw();
                field.focus();
                pick(day);
              },
            },
            String(i + 1),
          );
        }),
      ),
    );
  }

  field.addEventListener('click', () => {
    open = !open;
    draw();
  });

  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && value) {
      open = false;
      draw();
      field.focus();
      return e.stopPropagation();
    }
    if (!e.target.closest('.days')) return;
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const other = { PageUp: -1, PageDown: 1 }[e.key];
    if (!days && !other) return;
    e.preventDefault();
    move(days ? dayFrom(days, new Date(at)) : months(other));
    box.querySelector('.days [tabindex="0"]').focus();
  });

  draw();
  return root;
}
