import { useTranslations } from "next-intl";
import { formatCourseList } from "./_home/missing-guides";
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
        {o.sameCountry
          ? t("sameCountry", { name: o.name })
          : o.countryKnown
            ? o.name
            : t("noCountry", { name: o.name })}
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

type Note = Pick<
  DestinationChoices,
  "groups" | "leftOut" | "someShown" | "originUnknown"
>;

/** Those of their own country that are only there because they saved them. */
const withoutOffer = ({ groups }: Note) =>
  groups.flatMap((g) => g.options).filter((o) => o.sameCountry);

/** What describes the list; undefined when there is nothing to say. */
export function destinationNoteId(choices: Note): string | undefined {
  return choices.leftOut ||
    choices.originUnknown ||
    withoutOffer(choices).length > 0
    ? "destination-note"
    : undefined;
}

/** What the list leaves out and why, or what could not be checked. */
export function DestinationNote({ choices }: { choices: Note }) {
  const t = useTranslations("StudentDestinationChoice");
  const id = destinationNoteId(choices);
  if (!id) return null;
  const lacking = withoutOffer(choices);
  return (
    <div
      id={id}
      className="flex flex-col gap-1 text-sm text-pretty text-muted-foreground"
    >
      {lacking.length > 0 ? (
        <p>
          {t("sameCountryNote", {
            names: formatCourseList(lacking.map((o) => o.name)),
            count: lacking.length,
          })}
        </p>
      ) : null}
      {choices.leftOut ? (
        <p>
          {t("leftOut", {
            country: choices.leftOut,
            some: choices.someShown ? "yes" : "no",
          })}
        </p>
      ) : null}
      {choices.originUnknown ? <p>{t("originUnknown")}</p> : null}
    </div>
  );
}
