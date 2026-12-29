import { useTranslations } from "next-intl";
import type {
  DestinationChoices,
  DestinationGroup,
} from "./destination-choices";

/** The options of a list of destinations, by what is known of each. */
export function DestinationOptions({
  groups,
}: {
  groups: readonly DestinationGroup[];
}) {
  const t = useTranslations("StudentDestinationChoice");
  const list = (options: DestinationGroup["options"]) =>
    options.map((o) => (
      <option key={o.id} value={o.id}>
        {o.countryKnown ? o.name : t("noCountry", { name: o.name })}
      </option>
    ));
  const [only, second] = groups;
  if (only && !second && only.key === "others") return list(only.options);
  return groups.map((g) => (
    <optgroup key={g.key} label={t("group", { key: g.key })}>
      {list(g.options)}
    </optgroup>
  ));
}

type Note = Pick<DestinationChoices, "leftOut" | "originUnknown">;

/** What describes the list; undefined when there is nothing to say. */
export function destinationNoteId(choices: Note): string | undefined {
  return choices.leftOut || choices.originUnknown
    ? "destination-note"
    : undefined;
}

/** What the list leaves out and why, or what could not be checked. */
export function DestinationNote({ choices }: { choices: Note }) {
  const t = useTranslations("StudentDestinationChoice");
  const id = destinationNoteId(choices);
  if (!id) return null;
  return (
    <p id={id} className="text-sm text-pretty text-muted-foreground">
      {choices.leftOut
        ? t("leftOut", { country: choices.leftOut })
        : t("originUnknown")}
    </p>
  );
}
