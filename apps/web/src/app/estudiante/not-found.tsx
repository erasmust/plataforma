import { PageNotFound } from "../../components/page-not-found";
import { PageMargins } from "./page-margins";

export default function StudentNotFound() {
  return (
    <PageMargins>
      <PageNotFound home="/estudiante" />
    </PageMargins>
  );
}
