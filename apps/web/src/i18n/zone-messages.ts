import type es from "../../messages/es.json";

type Namespace = keyof typeof es;

/**
 * The texts that travel to the browser: only those that the client components
 * of each zone ask for. Server components read all of them and send none.
 * `zone-messages.test.ts` walks the components and says what is missing here.
 */
export const ZONE_NAMESPACES = {
  /** Root layout: the public frame, the access pages and the error screen. */
  acceso: [
    "AppError",
    "AuthFrame",
    "Common",
    "ForgotPassword",
    "FormErrors",
    "PasswordInput",
    "ResetPassword",
    "SignIn",
    "SignUp",
    "TwoFactorVerify",
  ],
  portada: ["Common", "Home", "StudentShell"],
  catalogo: [
    "Common",
    "Erasmo",
    "PublicCatalog",
    "SessionEnded",
    "SessionUnchecked",
    "SignOut",
    "StudentCommands",
    "StudentHomeSince",
    "StudentHomeTodo",
    "StudentShell",
  ],
  cuenta: [
    "Common",
    "DeleteAccount",
    "Erasmo",
    "FormErrors",
    "PasswordInput",
    "SessionEnded",
    "SessionUnchecked",
    "SignOut",
    "StudentCommands",
    "StudentHomeSince",
    "StudentHomeTodo",
    "StudentShell",
    "TwoFactorSetup",
  ],
  equipo: [
    "FormErrors",
    "InstitutionErrors",
    "InstitutionFields",
    "Institutions",
    "ReviewErrors",
    "ReviewQueue",
    "RuleParametersHelp",
    "Rules",
    "RuleTypes",
    "SignOut",
    "Team",
  ],
  estudiante: [
    "Erasmo",
    "FormErrors",
    "SessionEnded",
    "SessionUnchecked",
    "SignOut",
    "StudentAnalysis",
    "StudentCommands",
    "StudentComparison",
    "StudentContext",
    "StudentCourses",
    "StudentDeadlines",
    "StudentDocuments",
    "StudentError",
    "StudentHome",
    "StudentHomeAddToProposal",
    "StudentHomeEvidence",
    "StudentHomeMonth",
    "StudentHomeSince",
    "StudentHomeTodo",
    "StudentHomeWatcher",
    "StudentMap",
    "StudentMotor",
    "StudentPlan",
    "StudentProposalFrame",
    "StudentProposalPaper",
    "StudentProposals",
    "StudentProposalVersions",
    "StudentSaved",
    "StudentShell",
    "StudentWelcome",
  ],
} as const satisfies Record<string, readonly Namespace[]>;

export type Zone = keyof typeof ZONE_NAMESPACES;
