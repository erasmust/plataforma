import type { RobotsEvaluation } from "../../packages/core/sources/src/robots.ts";

type Scope = {
  institution: string;
  campus: string;
  stage: "arrival" | "return";
};

type Semester = `${number}-${1 | 2}`;
export type Link = Scope & {
  url: string;
  robots: RobotsEvaluation["allowed"] | null;
  legalNoticeAllows: boolean | null;
  instructionVersion?: string;
  instructionsVerifiedAt: string | null;
  lastChecked: Semester | null;
};

type SimulatedResult = 200 | 301 | 302 | 403 | 404 | 429 | 503 | "timeout";

function inspect(link: Link, simulate: () => SimulatedResult) {
  if (link.robots === false || link.legalNoticeAllows === false)
    return "restricted";
  if (link.robots !== true || link.legalNoticeAllows !== true) return "pending";

  switch (simulate()) {
    case 200:
      return "reachable";
    case 403:
      return "restricted";
    case 404:
      return "broken";
    default:
      // Redirections require a separate review of the target and its scope.
      return "pending";
  }
}

export type LinkReview = Scope & {
  url: string;
  reviewer: "team";
  semester: Semester;
  status: ReturnType<typeof inspect>;
  instructionVersion?: string;
  instructionsVerifiedAt: string | null;
};

export function reviewSemester(
  scope: Scope,
  semester: Semester,
  links: readonly Link[],
  simulate: (url: string) => SimulatedResult,
): LinkReview[] {
  return links
    .filter(
      (link) =>
        link.institution === scope.institution &&
        link.campus === scope.campus &&
        link.stage === scope.stage &&
        (link.lastChecked === null || link.lastChecked < semester),
    )
    .map((link) => ({
      ...scope,
      url: link.url,
      reviewer: "team" as const,
      semester,
      status: inspect(link, () => simulate(link.url)),
      instructionVersion: link.instructionVersion,
      instructionsVerifiedAt: link.instructionsVerifiedAt,
    }));
}
