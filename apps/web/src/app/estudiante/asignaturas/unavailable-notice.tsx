import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import type { UnavailableSelectedCourse } from "./courses-model";

type Course = Pick<UnavailableSelectedCourse, "outsidePlan" | "planUnknown">;

/** Why some of the chosen courses cannot be compared yet, each with its own
 * reason: every one of them is counted once. */
export function UnavailableNotice({ courses }: { courses: readonly Course[] }) {
  const t = useTranslations("StudentCourses");
  const unknown = courses.filter((c) => c.planUnknown).length;
  const outside = courses.filter((c) => !c.planUnknown && c.outsidePlan).length;
  const noGuide = courses.length - unknown - outside;
  const reasons = [
    { title: "planUnknownTitle", body: "planUnknownBody", count: unknown },
    { title: "outsidePlanTitle", body: "outsidePlanBody", count: outside },
    {
      title: "unavailableBannerTitle",
      body: "unavailableBannerBody",
      count: noGuide,
    },
  ] as const;
  const [first, ...others] = reasons.filter((r) => r.count > 0);
  if (!first) return null;
  return (
    <Alert role="note">
      <AlertTitle>
        {t(others.length > 0 ? "severalReasonsTitle" : first.title)}
      </AlertTitle>
      <AlertDescription className="grid gap-1">
        {[first, ...others].map((r) => (
          <p key={r.body}>{t(r.body, { count: r.count })}</p>
        ))}
      </AlertDescription>
    </Alert>
  );
}
