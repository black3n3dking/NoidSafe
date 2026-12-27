// Our own drop-down lists: one to choose from, and one that suggests addresses while typing.
// They work with a mouse, a finger, the keyboard and a screen reader.
import { avatar, h, icon, short } from './ui.js';

let last = 0;
let closeOpen = () => {}; // only one list is open at a time

/** For when the page behind an open list goes away. */
export const closeList = () => closeOpen();

/** Shows `items` under `anchor`, or above it when there is no room below. Each item is { value, label, note, face },
 *  or has a `picture` of its own in place of the face that belongs to an address. */
function openList(anchor, items, { picked, onpick, onclose = () => {} }) {
  closeOpen();

  const id = `list-${++last}`;
  const lines = items.map((item, i) =>
    h(
      'div',
      { role: 'option', id: `${id}-${i}`, 'aria-selected': String(item.value === picked) },
      item.picture ? item.picture(26) : item.face && avatar(item.face, 26),
      h(
        'span',
        { class: 'two' },
        h('strong', {}, item.label),
        item.note && h('small', { class: item.picture ? 'num' : 'mono' }, item.note),
      ),
      item.value === picked && icon('check'),
    ),
  );
  const list = h('div', { class: 'options', id, role: 'listbox', popover: 'manual', 'aria-label': 'Choices' }, lines);
  let at = -1;
  let closed = false;

  function mark(i) {
    lines[at]?.classList.remove('on');
    at = Math.max(0, Math.min(lines.length - 1, i));
    lines[at].classList.add('on');
    lines[at].scrollIntoView({ block: 'nearest' });
    anchor.setAttribute('aria-activedescendant', lines[at].id);
  }

  function place() {
    if (!anchor.isConnected) return close();
    const box = anchor.getBoundingClientRect();
    const height = window.visualViewport?.height ?? innerHeight; // without the phone's keyboard
    const below = height - box.bottom - 12;
    const above = box.top - 12;
    const up = below < Math.min(list.scrollHeight, 200) && above > below;

    list.style.left = `${box.left}px`;
    list.style.width = `${Math.max(box.width, 128)}px`;
    list.style.maxHeight = `${Math.min(320, up ? above : below)}px`;
    list.style.top = up ? 'auto' : `${box.bottom + 6}px`;
    list.style.bottom = up ? `${innerHeight - box.top + 6}px` : 'auto';
  }

  const outside = (e) => {
    if (!list.contains(e.target) && !anchor.contains(e.target)) close();
  };

  const moved = (e) => {
    if (e.target !== list) place();
  };

  function close() {
    if (closed) return;
    closed = true;
    list.remove();
    closeOpen = () => {};
    document.removeEventListener('pointerdown', outside, true);
    removeEventListener('scroll', moved, true);
    removeEventListener('resize', place);
    removeEventListener('moved', close);
    anchor.setAttribute('aria-expanded', 'false');
    anchor.removeAttribute('aria-activedescendant');
    anchor.removeAttribute('aria-controls');
    onclose();
  }

  const pick = (i) => {
    close();
    onpick(items[i]);
  };

  list.addEventListener('pointerdown', (e) => e.preventDefault()); // the field keeps the focus
  list.addEventListener('mousedown', (e) => e.preventDefault());
  lines.forEach((line, i) => line.addEventListener('click', () => pick(i)));

  (anchor.closest('dialog') ?? document.body).append(list);
  list.showPopover?.();
  closeOpen = close;
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-controls', id);
  place();
  document.addEventListener('pointerdown', outside, true);
  addEventListener('scroll', moved, true);
  addEventListener('resize', place);
  addEventListener('moved', close);
  return { mark, pick, close, current: () => at };
}

/** A field that opens a list. `options` are [value, label, address], where the address is for people and may be left out, or whole items. */
export function choose(options, value, onchange) {
  const items = options.map((option) => {
    if (!Array.isArray(option)) return option;
    const [v, label, address] = option;
    return { value: String(v), label, note: address && short(address), face: address };
  });
  let picked = String(value);
  let list = null;
  let typed = '';
  let typedAt = 0;

  const face = h('span', {});
  const field = h(
    'button',
    { type: 'button', class: 'select', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
    face,
    icon('down'),
  );
  const where = () => items.findIndex((x) => x.value === picked);

  const show = () => {
    const { label, picture } = items[where()] ?? items[0];
    face.replaceChildren(...(picture ? [picture(22), label] : [label]));
  };

  function open() {
    list = openList(field, items, {
      picked,
      onpick: (item) => {
        picked = item.value;
        show();
        onchange(item.value);
      },
      onclose: () => {
        list = null;
      },
    });
    list.mark(Math.max(0, where()));
  }

  field.addEventListener('click', () => (list ? list.close() : open()));
  field.addEventListener('keydown', (e) => {
    const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!list) {
      if (!letter && !['ArrowDown', 'ArrowUp'].includes(e.key)) return; // Enter and Space already click
      open();
      if (!letter) return e.preventDefault();
    }
    if (letter) {
      typed = Date.now() - typedAt < 800 ? typed + e.key : e.key;
      typedAt = Date.now();
      const found = items.findIndex((x) => x.label.toLowerCase().startsWith(typed.toLowerCase()));
      if (found >= 0) list.mark(found);
      return;
    }

    const to = { ArrowDown: list.current() + 1, ArrowUp: list.current() - 1, Home: 0, End: items.length - 1 }[e.key];
    if (e.key === 'Tab') return list.close();
    if (to !== undefined) list.mark(to);
    else if (e.key === 'Enter' || e.key === ' ') list.pick(list.current());
    else if (e.key === 'Escape') list.close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  show();
  return field;
}

/** The name that belongs to the address in this field, shown below it, so that whoever was picked stays recognizable. `people` are
 *  [address, name, remark], and a remark such as “name from the safe code” stays visible too. */
export function pickedName(input, people) {
  const line = h('small', { class: 'picked', role: 'status' });
  const show = () => {
    const [address, name, remark] = people.find(([a]) => a === input.value.trim()) ?? [];
    line.replaceChildren(...(name ? [avatar(address, 20), remark ? `${name} · ${remark}` : name] : []));
  };
  input.addEventListener('input', show);
  show();
  return line;
}

/** Suggests saved people under an address field. `people` are [address, name, remark], and `fits` may leave some out. */
export function suggest(input, people, fits = () => true) {
  let list = null;
  for (const [k, v] of [
    ['role', 'combobox'],
    ['aria-autocomplete', 'list'],
    ['aria-expanded', 'false'],
  ])
    input.setAttribute(k, v);

  function look() {
    const text = input.value.trim().toLowerCase();
    const found = people
      .filter(([a, n]) => a !== input.value.trim() && (n.toLowerCase().includes(text) || a.startsWith(text)) && fits(a))
      .slice(0, 50)
      .map(([a, n, remark]) => ({ value: a, label: n, note: short(a) + (remark ? ` · ${remark}` : ''), face: a }));

    list?.close();
    if (!found.length) return;
    list = openList(input, found, {
      onpick: ({ value }) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        list?.close(); // the new text looks for suggestions again
      },
      onclose: () => {
        list = null;
      },
    });
  }

  input.addEventListener('input', look);
  input.addEventListener('click', () => list || look());
  input.addEventListener('blur', () => list?.close());
  input.addEventListener('keydown', (e) => {
    if (!list) {
      if (e.key === 'ArrowDown') look();
      return;
    }
    if (e.key === 'ArrowDown') list.mark(list.current() + 1);
    else if (e.key === 'ArrowUp') list.mark(list.current() - 1);
    else if (e.key === 'Enter' && list.current() >= 0) list.pick(list.current());
    else if (e.key === 'Escape') list.close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return input;
}
