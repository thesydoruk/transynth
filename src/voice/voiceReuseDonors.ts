/**
 * Which mods may give their takes to another mod (`reuseSynthesizedVoice`).
 *
 * Only mods of the same game. Line keys of different games collide (a Fallout 4
 * FormID is also a Starfield one), and every donor costs a full snapshot of its
 * takes: for Fallout 4 the mods of other games were a quarter of the donors and
 * could never give a take.
 */
import type { Tx } from '../db';

export type VoiceReuseDest = {
  modId: number;
  game: string;
  lines: ReadonlyArray<{ lineKey: string }>;
};

/** Other imported versions of the same mod, newest first. */
const listSameNameVoiceReuseModIds = async (db: Tx, dest: VoiceReuseDest): Promise<number[]> => {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM mods
     WHERE name = (SELECT name FROM mods WHERE id = $1)
       AND id != $1
       AND game = $2
     ORDER BY created_at DESC`,
    [dest.modId, dest.game],
  );
  return rows.map((row) => row.id);
};

/** Mods of the game that already synthesized at least one of these line keys. */
const listOverlappingVoiceReuseModIds = async (
  db: Tx,
  dest: VoiceReuseDest,
  targetLang: string,
  lineKeys: string[],
): Promise<number[]> => {
  if (lineKeys.length === 0) return [];
  const { rows } = await db.query<{ mod_id: number }>(
    `SELECT DISTINCT s.mod_id
     FROM voice_synthesis_state s
     JOIN mods m ON m.id = s.mod_id
     WHERE s.target_lang = $1
       AND s.mod_id != $2
       AND m.game = $4
       AND s.line_key = ANY($3::text[])`,
    [targetLang.trim().toLowerCase(), dest.modId, lineKeys, dest.game],
  );
  return rows.map((row) => row.mod_id);
};

/**
 * Donor mods in the order they are tried: other versions of the mod first, then
 * the mods that share a line key with it. `explicit` names the donors instead;
 * it is the caller's choice and is not checked against the game here.
 */
export const listVoiceReuseDonorModIds = async (
  db: Tx,
  dest: VoiceReuseDest,
  targetLang: string,
  explicit?: number[],
): Promise<number[]> => {
  if (explicit && explicit.length > 0) {
    return [...new Set(explicit.filter((id) => id > 0 && id !== dest.modId))];
  }
  const lineKeys = [...new Set(dest.lines.map((line) => line.lineKey))];
  const ids = new Set<number>([
    ...(await listSameNameVoiceReuseModIds(db, dest)),
    ...(await listOverlappingVoiceReuseModIds(db, dest, targetLang, lineKeys)),
  ]);
  ids.delete(dest.modId);
  return [...ids];
};
