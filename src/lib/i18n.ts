/**
 * UI strings — French and English, flat keys, tiny interpolation.
 *
 * Defaults to French (the project's first audience) and honours the browser
 * language otherwise. The model's commentary language is a separate setting so
 * the interface and the trash talk can differ.
 */
export type Locale = "fr" | "en";

const en = {
  "app.name": "LLM CHESS",
  "app.tagline": "Two models. One board.",
  "app.subtitle": "Any OpenAI-compatible endpoint can sit down and play.",

  "nav.newGame": "New game",
  "nav.settings": "Connection",
  "nav.flip": "Flip board",
  "nav.copyPgn": "Copy PGN",
  "nav.takeBack": "Take back",
  "nav.stop": "Stop",
  "nav.close": "Close",
  "nav.save": "Save",
  "nav.cancel": "Cancel",

  "players.title": "Players",
  "players.white": "White",
  "players.black": "Black",
  "players.human": "Human",
  "players.llm": "Model",
  "players.model": "Model",
  "players.reasoning": "Thinking",
  "players.temperature": "Temperature",
  "players.maxTokens": "Max tokens",
  "players.docs": "Theory library",
  "players.docsHint": "Let the model search the external chess corpus",
  "players.book": "Opening book",
  "players.bookHint": "Let the model query the Lichess masters database",
  "players.language": "Speaks",
  "players.advanced": "Advanced",
  "players.structured": "Structured output",
  "players.structuredHint": "Constrain the answer to the legal move list (recommended)",
  "players.preset": "Quick start",
  "players.preset.llmVsLlm": "AI vs AI",
  "players.preset.humanVsLlm": "You vs AI",
  "players.preset.humanVsHuman": "Two players",

  "reasoning.off": "Off",
  "reasoning.low": "Low",
  "reasoning.medium": "Medium",
  "reasoning.high": "High",

  "game.thinking": "thinking",
  "game.toMove": "to move",
  "game.check": "Check",
  "game.turn": "Move",
  "game.result": "Result",
  "game.moves": "Moves",
  "game.noMoves": "No move played yet",
  "game.noModel": "no model selected",
  "game.plies": "{n} plies",
  "nav.source": "source",
  "connection.required": "API key required",
  "connection.requiredHint": "The models need an OpenAI-compatible endpoint before they can play.",
  "connection.open": "Configure",
  "game.newGameConfirm": "Start a new game?",
  "game.vs": "vs",

  "status.checkmate": "Checkmate",
  "status.stalemate": "Stalemate",
  "status.insufficient-material": "Draw — insufficient material",
  "status.threefold-repetition": "Draw — threefold repetition",
  "status.fifty-moves": "Draw — fifty-move rule",
  "status.draw": "Draw",
  "status.playing": "In progress",
  "status.resigned": "Resignation",

  "commentary.title": "Commentary",
  "commentary.empty": "The models explain their moves here. Start a game to hear them think.",
  "commentary.placeholder": "Write a note to the model (optional)…",
  "commentary.send": "Send",
  "commentary.fallback": "No legal answer from the model — a safety move was played.",
  "commentary.thoughts": "Reasoning",
  "commentary.tools": "Lookups",
  "commentary.tokens": "tokens",
  "commentary.seconds": "s",
  "commentary.retry": "Retry",
  "commentary.interrupted": "Interrupted",
  "commentary.you": "You",
  "commentary.queued": "Note sent — it applies to the next move.",
  "tool.search_chess_theory": "Theory search",
  "tool.read_chess_theory": "Theory read",
  "tool.get_opening_book": "Opening book",

  "settings.title": "Connection",
  "settings.subtitle": "Any OpenAI-compatible API: OpenAI, OpenRouter, Groq, vLLM, Ollama, LM Studio…",
  "settings.baseUrl": "Base URL",
  "settings.apiKey": "API key",
  "settings.apiKeyHint": "Stored in this browser only, sent through the local proxy.",
  "settings.serverKey": "A server-side key is configured: nothing to enter here.",
  "settings.headers": "Extra headers (JSON)",
  "settings.models": "Load models",
  "settings.modelsLoading": "Loading…",
  "settings.modelsError": "Could not load models — you can still type a model id.",
  "settings.test": "Test connection",
  "settings.testOk": "Connection OK",
  "settings.language": "Interface language",
  "settings.privacy": "The key is never logged; it is forwarded only to the endpoint above.",

  "kb.title": "Theory library",
  "kb.ready": "topics loaded",
  "kb.readyHint": "Models can search this corpus on demand. The documents live outside the repository.",
  "kb.missing": "not installed",
  "kb.missingHint": "Run `npm run kb:build` to download the corpus outside the repository.",
  "kb.on": "on",
  "kb.off": "off",

  "misc.copied": "Copied",
  "misc.error": "Something went wrong",
  "misc.retry": "Retry",
  "misc.loading": "Loading…",
  "misc.on": "On",
  "misc.off": "Off",
} as const;

export type TranslationKey = keyof typeof en;

const fr: Record<TranslationKey, string> = {
  "app.name": "LLM CHESS",
  "app.tagline": "Deux modèles. Un échiquier.",
  "app.subtitle": "N'importe quelle API compatible OpenAI peut s'asseoir et jouer.",

  "nav.newGame": "Nouvelle partie",
  "nav.settings": "Connexion",
  "nav.flip": "Retourner",
  "nav.copyPgn": "Copier le PGN",
  "nav.takeBack": "Annuler",
  "nav.stop": "Arrêter",
  "nav.close": "Fermer",
  "nav.save": "Enregistrer",
  "nav.cancel": "Annuler",

  "players.title": "Joueurs",
  "players.white": "Blancs",
  "players.black": "Noirs",
  "players.human": "Humain",
  "players.llm": "Modèle",
  "players.model": "Modèle",
  "players.reasoning": "Réflexion",
  "players.temperature": "Température",
  "players.maxTokens": "Tokens max",
  "players.docs": "Bibliothèque théorique",
  "players.docsHint": "Autoriser la recherche dans le corpus d'échecs externe",
  "players.book": "Livre d'ouvertures",
  "players.bookHint": "Autoriser l'interrogation de la base maîtres de Lichess",
  "players.language": "Langue",
  "players.advanced": "Avancé",
  "players.structured": "Sortie structurée",
  "players.structuredHint": "Contraindre la réponse à la liste des coups légaux (recommandé)",
  "players.preset": "Démarrage rapide",
  "players.preset.llmVsLlm": "IA vs IA",
  "players.preset.humanVsLlm": "Vous vs IA",
  "players.preset.humanVsHuman": "2 joueurs",

  "reasoning.off": "Aucune",
  "reasoning.low": "Faible",
  "reasoning.medium": "Moyenne",
  "reasoning.high": "Élevée",

  "game.thinking": "réfléchit",
  "game.toMove": "au trait",
  "game.check": "Échec",
  "game.turn": "Coup",
  "game.result": "Résultat",
  "game.moves": "Coups",
  "game.noMoves": "Aucun coup joué",
  "game.noModel": "aucun modèle sélectionné",
  "game.plies": "{n} coups",
  "nav.source": "code",
  "connection.required": "Clé API requise",
  "connection.requiredHint": "Les modèles ont besoin d'un endpoint compatible OpenAI pour jouer.",
  "connection.open": "Configurer",
  "game.newGameConfirm": "Démarrer une nouvelle partie ?",
  "game.vs": "contre",

  "status.checkmate": "Échec et mat",
  "status.stalemate": "Pat",
  "status.insufficient-material": "Nulle — matériel insuffisant",
  "status.threefold-repetition": "Nulle — répétition triple",
  "status.fifty-moves": "Nulle — règle des 50 coups",
  "status.draw": "Nulle",
  "status.playing": "En cours",
  "status.resigned": "Abandon",

  "commentary.title": "Commentaires",
  "commentary.empty": "Les modèles expliquent leurs coups ici. Lancez une partie pour les entendre réfléchir.",
  "commentary.placeholder": "Écrire une consigne au modèle (facultatif)…",
  "commentary.send": "Envoyer",
  "commentary.fallback": "Aucun coup légal renvoyé par le modèle — un coup de sécurité a été joué.",
  "commentary.thoughts": "Raisonnement",
  "commentary.tools": "Recherches",
  "commentary.tokens": "tokens",
  "commentary.seconds": "s",
  "commentary.retry": "Réessayer",
  "commentary.interrupted": "Interrompu",
  "commentary.you": "Vous",
  "commentary.queued": "Consigne transmise — elle s'appliquera au prochain coup.",
  "tool.search_chess_theory": "Recherche théorie",
  "tool.read_chess_theory": "Lecture théorie",
  "tool.get_opening_book": "Livre d'ouvertures",

  "settings.title": "Connexion",
  "settings.subtitle": "Toute API compatible OpenAI : OpenAI, OpenRouter, Groq, vLLM, Ollama, LM Studio…",
  "settings.baseUrl": "URL de base",
  "settings.apiKey": "Clé API",
  "settings.apiKeyHint": "Stockée dans ce navigateur uniquement, transmise via le proxy local.",
  "settings.serverKey": "Une clé est configurée côté serveur : rien à saisir ici.",
  "settings.headers": "En-têtes supplémentaires (JSON)",
  "settings.models": "Charger les modèles",
  "settings.modelsLoading": "Chargement…",
  "settings.modelsError": "Impossible de charger les modèles — vous pouvez saisir un id à la main.",
  "settings.test": "Tester la connexion",
  "settings.testOk": "Connexion OK",
  "settings.language": "Langue de l'interface",
  "settings.privacy": "La clé n'est jamais journalisée ; elle n'est transmise qu'à l'endpoint ci-dessus.",

  "kb.title": "Bibliothèque théorique",
  "kb.ready": "sujets chargés",
  "kb.readyHint": "Les modèles peuvent interroger ce corpus à la demande. Les documents restent hors du dépôt.",
  "kb.missing": "non installée",
  "kb.missingHint": "Lancez `npm run kb:build` pour télécharger le corpus hors du dépôt.",
  "kb.on": "activée",
  "kb.off": "désactivée",

  "misc.copied": "Copié",
  "misc.error": "Un problème est survenu",
  "misc.retry": "Réessayer",
  "misc.loading": "Chargement…",
  "misc.on": "Oui",
  "misc.off": "Non",
};

export const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = { en, fr };

export function translate(locale: Locale, key: TranslationKey, vars?: Record<string, string | number>): string {
  const template = DICTIONARIES[locale][key] ?? DICTIONARIES.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

export const LOCALES: { value: Locale; label: string }[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
];

/** Languages the models can write their commentary in (value = what the prompt says). */
export const COMMENTARY_LANGUAGES = [
  "Français",
  "English",
  "Español",
  "Deutsch",
  "Italiano",
  "Português",
  "中文",
  "日本語",
] as const;

/** Default commentary language for a given interface locale. */
export function commentaryLanguageFor(locale: Locale): string {
  return locale === "fr" ? "Français" : "English";
}
