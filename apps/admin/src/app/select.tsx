'use client';
/**
 * The portal's one drop-down (owner, 17 December 2026: every drop-down custom and the same in every app). It takes the
 * same props and <option>/<optgroup> children as <select>, so a page swaps `<select` for `<Select` and nothing else:
 *   - a form still reads it: a (visually hidden) input carries `name` and the value, and `required` works;
 *   - `onChange` gets an event-like object whose `target` and `currentTarget` have `value` and `name`.
 * It follows the "select-only combobox" pattern of the ARIA Authoring Practices: arrows, Home/End, Enter/Space,
 * Escape, Tab and typing the first letters all work, and a screen reader hears the field's label and the choice.
 */
import { placeName } from './names.mjs';
import { Children, type CSSProperties, isValidElement, type KeyboardEvent, type ReactElement, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

type Option = { value: string; label: string; disabled: boolean; group?: string };
export type SelectChange = { target: { value: string; name: string }; currentTarget: { value: string; name: string } };

type Props = {
  name?: string; value?: string | number; defaultValue?: string | number; onChange?: (event: SelectChange) => void;
  disabled?: boolean; required?: boolean; id?: string; className?: string; title?: string; style?: CSSProperties;
  'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; children?: ReactNode;
};

const textOf = (node: ReactNode): string => Children.toArray(node).map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '').join('');

function optionsOf(children: ReactNode, group?: string): Option[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement(child)) return [];
    const element = child as ReactElement<{ value?: string | number; disabled?: boolean; label?: string; children?: ReactNode }>;
    if (element.type === 'optgroup') return optionsOf(element.props.children, element.props.label);
    if (element.type !== 'option') return optionsOf(element.props.children, group);
    const label = textOf(element.props.children);
    return [{ value: element.props.value === undefined ? label : String(element.props.value), label, disabled: !!element.props.disabled, group }];
  });
}

export function Select({ name = '', value, defaultValue, onChange, disabled, required, id, className, title, style, children, ...aria }: Props) {
  const options = useMemo(() => optionsOf(children), [children]);
  const [own, setOwn] = useState(() => String(defaultValue ?? options.find(o => !o.disabled)?.value ?? ''));
  const current = value === undefined ? own : String(value);
  const chosen = options.find(o => o.value === current);
  // Closed, a choice from one of several groups names its group too: two shops may each have a «الفرع الرئيسي».
  const grouped = !!chosen?.group && options.some(o => o.group !== chosen.group);
  const [open, setOpen] = useState(false), [active, setActive] = useState(-1), [above, setAbove] = useState(false);
  const base = useId(), buttonId = id ?? `${base}-field`, listId = `${base}-list`, button = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null), typed = useRef({ text: '', at: 0 });

  const choose = useCallback((option: Option) => {
    if (option.disabled) return;
    setOpen(false); button.current?.focus();
    if (option.value === current) return;
    if (value === undefined) setOwn(option.value);
    const target = { value: option.value, name };
    onChange?.({ target, currentTarget: target });
  }, [current, name, onChange, value]);

  const show = () => {
    if (disabled) return;
    const box = button.current?.getBoundingClientRect();
    setAbove(!!box && window.innerHeight - box.bottom < 300 && box.top > window.innerHeight - box.bottom);
    setActive(Math.max(0, options.findIndex(o => o.value === current)));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!button.current?.contains(event.target as Node) && !list.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  useEffect(() => { if (open && active >= 0) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  const step = (from: number, by: number) => {
    for (let i = from + by; i >= 0 && i < options.length; i += by) if (!options[i].disabled) return i;
    return from;
  };
  // Typing a choice's first letters moves to it, open or closed, as a native drop-down does.
  const typing = () => typed.current.text !== '' && Date.now() - typed.current.at <= 700;
  const type = (letter: string) => {
    const memory = typed.current;
    memory.text = typing() ? memory.text + letter : letter; memory.at = Date.now();
    const start = open ? active : options.findIndex(o => o.value === current);
    const order = [...options.keys()].map(i => (i + start + (memory.text.length === 1 ? 1 : 0)) % options.length);
    const found = order.find(i => !options[i].disabled && options[i].label.trim().toLowerCase().startsWith(memory.text.toLowerCase()));
    if (found !== undefined) { if (open) setActive(found); else choose(options[found]); }
  };
  const keys = (event: KeyboardEvent) => {
    if (disabled) return;
    const last = options.length - 1;
    switch (event.key) {
      case 'ArrowDown': case 'ArrowUp':
        event.preventDefault();
        if (!open) { if (event.altKey || event.key === 'ArrowDown') show(); return; }
        setActive(i => step(i, event.key === 'ArrowDown' ? 1 : -1)); return;
      case 'Home': if (open) { event.preventDefault(); setActive(step(-1, 1)); } return;
      case 'End': if (open) { event.preventDefault(); setActive(step(last + 1, -1)); } return;
      case 'Enter': case ' ':
        event.preventDefault();
        // Inside a name of two words the space is a letter like the others.
        if (event.key === ' ' && typing()) { type(' '); return; }
        typed.current.text = '';
        if (!open) show(); else if (options[active]) choose(options[active]);
        return;
      case 'Escape': if (open) { event.preventDefault(); setOpen(false); } return;
      case 'Tab': if (open) { if (options[active]) choose(options[active]); setOpen(false); } return;
      default:
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
        type(event.key);
    }
  };

  let lastGroup: string | undefined;
  return <span className={`select${open ? ' open' : ''}${disabled ? ' disabled' : ''}${className ? ` ${className}` : ''}`} style={style}>
    <button ref={button} type="button" id={buttonId} title={title} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
      aria-activedescendant={open && active >= 0 ? `${base}-${active}` : undefined} aria-required={required || undefined} disabled={disabled}
      aria-label={aria['aria-label']} aria-labelledby={aria['aria-labelledby']} aria-describedby={aria['aria-describedby']}
      onClick={() => (open ? setOpen(false) : show())} onKeyDown={keys}>
      <span className="select-value" dir="auto">{grouped ? placeName(chosen.group, chosen.label) : chosen?.label ?? ''}</span>
      <svg className="select-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
    </button>
    {/* What a form reads, and what `required` checks; never focused or read out itself. */}
    <input className="select-proxy" tabIndex={-1} aria-hidden="true" name={name || undefined} value={current} required={required} disabled={disabled}
      onChange={() => undefined} onFocus={() => button.current?.focus()} />
    {open && <ul ref={list} id={listId} role="listbox" className={`select-list${above ? ' above' : ''}`} aria-label={aria['aria-label']} aria-labelledby={aria['aria-label'] ? undefined : buttonId}>
      {options.map((option, index) => {
        const header = option.group !== lastGroup && option.group ? <li role="presentation" className="select-group" key={`g-${index}`}>{option.group}</li> : null;
        lastGroup = option.group;
        return [header, <li key={`${option.value}-${index}`} id={`${base}-${index}`} data-index={index} data-value={option.value} role="option"
          aria-selected={option.value === current} aria-disabled={option.disabled || undefined}
          className={`${index === active ? 'active ' : ''}${option.value === current ? 'chosen' : ''}`}
          onPointerMove={() => !option.disabled && setActive(index)}
          // The select usually sits inside a <label>: a click on an option would also "activate" the label, which
          // clicks this button and opened the list again (QA 2026-12-17, Playwright). preventDefault stops that.
          onClick={event => { event.preventDefault(); choose(option); }}>
          <span>{option.label}</span>{option.value === current && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>}
        </li>];
      })}
    </ul>}
  </span>;
}
