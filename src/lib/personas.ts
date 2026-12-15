import type { Locale } from "./i18n";

export const PERSONA_IDS = ["compass", "spark", "mason"] as const;
export type PersonaId = (typeof PERSONA_IDS)[number];

interface Persona {
  copy: Record<Locale, { name: string; description: string }>;
  strategy: string;
  voice: string;
  weights: { check: number; capture: number; center: number; development: number; castle: number };
}

export const PERSONAS: Record<PersonaId, Persona> = {
  compass: {
    copy: {
      en: { name: "The Compass", description: "Balances development, king safety and tactical chances." },
      fr: { name: "La Boussole", description: "Équilibre le développement, la sécurité du roi et les occasions tactiques." },
    },
    strategy: "Balance development, central space, and forcing play. Break ties with the clearest plan.",
    voice: "Speak like a navigator choosing a route: calmly name the obstacle and where you want to go next.",
    weights: { check: 14, capture: 6, center: 14, development: 12, castle: 26 },
  },
  spark: {
    copy: {
      en: { name: "The Spark", description: "Develops quickly and looks for checks and captures that gain time." },
      fr: { name: "L’Étincelle", description: "Développe vite ses pièces et cherche les échecs et les prises qui gagnent du temps." },
    },
    strategy: "Favor initiative: rapid development, forcing checks, and sound captures. Do not sacrifice without a concrete line.",
    voice: "Use short, punchy sentences. Name the concrete threat or the reply you want to force.",
    weights: { check: 40, capture: 15, center: 6, development: 31, castle: 13 },
  },
  mason: {
    copy: {
      en: { name: "The Mason", description: "Claims the center and builds around a safe king." },
      fr: { name: "La Maçonne", description: "Occupe le centre et construit son jeu autour d’un roi en sécurité." },
    },
    strategy: "Favor quiet improvements: central occupation, a safe king, and a durable pawn structure. Make the opponent concede something before opening lines.",
    voice: "Sound patient and precise. Explain what the move reinforces and how it supports the next step.",
    weights: { check: 4, capture: 2, center: 27, development: 8, castle: 48 },
  },
};

export function personaId(value: unknown): PersonaId {
  return PERSONA_IDS.find((id) => id === value) ?? "compass";
}

export function getPersona(value: unknown): Persona {
  return PERSONAS[personaId(value)];
}
