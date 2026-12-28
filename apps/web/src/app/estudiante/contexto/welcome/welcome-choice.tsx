"use client";

import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "../../_home/icons";
import { normalizeSearchText } from "../../asignaturas/courses-model";

/** From here on, a list gets a search box. */
export const LONG_LIST = 8;
const FIRST_ROWS = 6;
const MORE_ROWS = 12;

const FOCUS =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring";
/** The native control covers its label: it is what people press and focus. */
const CONTROL =
  "absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-default";

type ChoiceProps = {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
};

function controlProps({
  onChange,
  ...control
}: Omit<ChoiceProps, "children">): ComponentProps<"input"> {
  return {
    ...control,
    onChange: (event) => onChange(event.target.checked),
    className: CONTROL,
  };
}

/** One answer among several: a dot, not the tick of the lists with many. */
function RadioMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-[26px] shrink-0 place-items-center rounded-full border-[1.5px] border-input transition-colors group-has-[:checked]:border-action"
    >
      <span className="size-3 rounded-full bg-action opacity-0 group-has-[:checked]:opacity-100" />
    </span>
  );
}

export function CheckMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-[26px] shrink-0 place-items-center rounded-full border-[1.5px] border-input text-transparent transition-colors group-has-[:checked]:border-action group-has-[:checked]:bg-action group-has-[:checked]:text-on-action"
    >
      <Icon name="check" size={14} strokeWidth={3} />
    </span>
  );
}

/** One line of a list, with its mark on the left. */
export function ChoiceRow({
  detail,
  end,
  aside,
  children,
  ...control
}: ChoiceProps & {
  detail?: string | null;
  end?: ReactNode;
  /** Its own control, out of the label. */
  aside?: ReactNode;
}) {
  return (
    <div className="flex items-center border-t last:border-b">
      <label
        className={`group relative flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-4 has-[:disabled]:cursor-default has-[:disabled]:opacity-60 px-0.5 py-2 has-[:focus-visible]:-outline-offset-2 ${FOCUS}`}
      >
        <input {...controlProps(control)} />
        {control.type === "radio" ? <RadioMark /> : <CheckMark />}
        <span className="min-w-0 flex-1 leading-snug wrap-anywhere">
          <span className="block text-lg group-has-[:checked]:font-bold">
            {children}
          </span>
          {detail ? (
            <span className="block font-data text-sm text-muted-foreground">
              {detail}
            </span>
          ) : null}
        </span>
        {end}
      </label>
      {aside}
    </div>
  );
}

/** The only answer there is, proposed as a card. */
export function ChoiceCard({
  badge,
  detail,
  children,
  ...control
}: ChoiceProps & { badge: string; detail: string }) {
  return (
    <label
      className={`group relative flex cursor-pointer items-center gap-4 rounded-lg border border-input p-5 leading-snug has-[:checked]:border-transparent has-[:checked]:bg-tint has-[:focus-visible]:outline-offset-2 sm:gap-[18px] sm:p-[22px] ${FOCUS}`}
    >
      <input {...controlProps(control)} />
      <span
        aria-hidden="true"
        className="grid h-11 min-w-11 shrink-0 place-items-center rounded-md bg-action px-2 text-sm font-bold tracking-tight text-on-action sm:h-[54px] sm:min-w-[54px] sm:text-md"
      >
        {badge}
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className="block text-lg font-bold tracking-[-0.01em]">
          {children}
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          {detail}
        </span>
      </span>
      <CheckMark />
    </label>
  );
}

export function Chip({ children, ...control }: ChoiceProps) {
  return (
    <label
      className={`relative inline-flex min-h-11 cursor-pointer items-center rounded-full border border-input px-[17px] text-body transition-colors hover:border-foreground has-[:checked]:border-action has-[:checked]:bg-action has-[:checked]:text-on-action has-[:focus-visible]:outline-offset-2 ${FOCUS}`}
    >
      <input {...controlProps(control)} />
      {children}
    </label>
  );
}

/** Search box of a long list. Enter filters; it does not send the step. */
export function ListFilter({
  id,
  label,
  placeholder,
  value,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="mb-3 flex items-center gap-3 rounded-full border border-input px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
      <Icon
        name="search"
        size={18}
        className="shrink-0 text-muted-foreground"
      />
      <input
        id={id}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        className="min-h-11 w-full min-w-0 bg-transparent text-base placeholder:text-muted-foreground focus:outline-none"
      />
    </div>
  );
}

/**
 * Rows of a list. A long one grows with a button and never scrolls inside the
 * page, so no row is cut and phones have a single scroll.
 */
export function ChoiceList<T>({
  legend,
  items,
  isChosen,
  children,
}: {
  legend: string;
  items: readonly T[];
  isChosen: (item: T) => boolean;
  children: (item: T) => ReactNode;
}) {
  const t = useTranslations("StudentWelcome");
  const listRef = useRef<HTMLFieldSetElement>(null);
  const focusRow = useRef<number | null>(null);
  // Coming back to the list, what was chosen is in sight.
  const [limit, setLimit] = useState(() =>
    Math.max(FIRST_ROWS, items.findLastIndex(isChosen) + 1),
  );
  const shown = items.length > LONG_LIST ? items.slice(0, limit) : items;

  useEffect(() => {
    if (focusRow.current === null) return;
    listRef.current
      ?.querySelectorAll<HTMLInputElement>("label input")
      [focusRow.current]?.focus();
    focusRow.current = null;
  });

  return (
    <>
      <fieldset ref={listRef}>
        <legend className="sr-only">{legend}</legend>
        {shown.map(children)}
      </fieldset>
      {shown.length < items.length ? (
        <button
          type="button"
          onClick={() => {
            focusRow.current = shown.length;
            setLimit(shown.length + MORE_ROWS);
          }}
          className="mt-2 min-h-11 cursor-pointer rounded-sm font-medium text-accent-text underline decoration-1 underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("showMore", { shown: shown.length, total: items.length })}
        </button>
      ) : null}
    </>
  );
}

/** One answer among several, with a search box when there are many. */
export function RadioList({
  name,
  legend,
  options,
  value,
  onSelect,
  filterLabel,
  filterPlaceholder,
  filterEmpty,
}: {
  name: string;
  legend: string;
  options: readonly { id: string; label: string; detail?: string | null }[];
  value: string;
  onSelect: (id: string) => void;
  filterLabel: string;
  filterPlaceholder: string;
  filterEmpty: string;
}) {
  const t = useTranslations("StudentWelcome");
  const [filter, setFilter] = useState("");
  const visible = useMemo(() => {
    const query = normalizeSearchText(filter);
    return query
      ? options.filter((option) =>
          normalizeSearchText(
            `${option.label} ${option.detail ?? ""}`,
          ).includes(query),
        )
      : options;
  }, [options, filter]);
  const long = options.length > LONG_LIST;
  return (
    <>
      {long ? (
        <ListFilter
          id={`${name}-filter`}
          label={filterLabel}
          placeholder={filterPlaceholder}
          value={filter}
          onChange={setFilter}
        />
      ) : null}
      {long ? (
        <p role="status" className="sr-only">
          {t("matches", { count: visible.length })}
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="py-4 text-muted-foreground">{filterEmpty}</p>
      ) : (
        <ChoiceList
          legend={legend}
          items={visible}
          isChosen={(option) => option.id === value}
        >
          {(option) => (
            <ChoiceRow
              key={option.id}
              type="radio"
              name={name}
              value={option.id}
              checked={value === option.id}
              onChange={() => onSelect(option.id)}
              detail={option.detail}
            >
              {option.label}
            </ChoiceRow>
          )}
        </ChoiceList>
      )}
    </>
  );
}
