import { describe, expect, it } from "vitest";
import { subjectsSharedWith } from "./candidate-ranking.ts";

const guide = (title: string, contents = "") => ({
  title,
  contents,
  learningOutcomes: null,
});

const sharedSubjects = (
  left: ReturnType<typeof guide>,
  right: ReturnType<typeof guide>,
) => subjectsSharedWith(left)(right);

describe("subjects two guides share", () => {
  it("names them in Spanish when each title is in the other guide", () => {
    expect(
      sharedSubjects(
        guide("Bases de Datos", "Modelo relacional y SQL."),
        guide("Databases in Practice", "Reports."),
      ),
    ).toEqual(["bases de datos"]);
  });

  it("is symmetric", () => {
    const pair = [
      guide("Redes de Computadores", "Encaminamiento."),
      guide("Computer Networks", "Routing."),
    ] as const;
    expect(sharedSubjects(pair[0], pair[1])).toEqual(
      sharedSubjects(pair[1], pair[0]),
    );
    expect(sharedSubjects(...pair)).not.toEqual([]);
  });

  it("asks for it both ways: a mention in passing is not the subject", () => {
    expect(
      sharedSubjects(
        guide("Bases de Datos", "Modelo relacional."),
        guide("Medieval History", "Sources kept in databases."),
      ),
    ).toEqual([]);
  });

  it("does not take a word used in another sense", () => {
    expect(
      sharedSubjects(
        guide("Didáctica de la educación física", "Juegos y deporte."),
        guide("Physics", "Motion, forces, heat and light."),
      ),
    ).toEqual([]);
  });

  it("says nothing of subjects it does not know", () => {
    expect(
      sharedSubjects(guide("Zymurgy Workshop"), guide("Zymurgy Workshop")),
    ).toEqual([]);
  });

  it("asks for the same subject, not for two that mention each other", () => {
    expect(
      sharedSubjects(
        guide(
          "Sistemas Operativos",
          "Procesos, memoria y redes de ordenadores.",
        ),
        guide("Computer Networks", "Routing. Sockets of operating systems."),
      ),
    ).toEqual([]);
  });

  it("does not take one subject among several for the whole course", () => {
    expect(
      sharedSubjects(
        guide("Redes de Computadores", "Bases de datos y sistemas operativos."),
        guide("Databases, Operating Systems and Computer Networks"),
      ),
    ).toEqual([]);
  });

  it("does not offer a thesis or a project on the subject as the course", () => {
    expect(
      sharedSubjects(
        guide("Bases de Datos"),
        guide("Master Thesis on Databases"),
      ),
    ).toEqual([]);
  });

  it("does not take a method two different subjects use", () => {
    expect(
      sharedSubjects(
        guide("Bases de Datos con Aprendizaje Automático"),
        guide("Machine Learning in Agriculture"),
      ),
    ).toEqual([]);
  });
});
