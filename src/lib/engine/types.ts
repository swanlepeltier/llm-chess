/** Server-side engine plumbing types. */

/** Search parameters handed to a UCI engine for one move. */
export interface EngineSearchOptions {
  /** Wall-clock budget in milliseconds. */
  movetime?: number;
  /** Hard depth cap (`0` = time based). */
  depth?: number;
  /** `UCI_Elo` strength limit (`0` = full strength). */
  elo?: number;
  threads?: number;
  hashMb?: number;
}
