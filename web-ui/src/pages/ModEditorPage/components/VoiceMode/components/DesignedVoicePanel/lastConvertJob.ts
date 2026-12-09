/** The conversion last started from a voice menu, per mod: its result stays in the panel. */
const lastConvertJobs = new Map<number, number>();

export const lastConvert = (modId: number): number | null => lastConvertJobs.get(modId) ?? null;

export const rememberConvert = (modId: number, jobId: number): void => {
  lastConvertJobs.set(modId, jobId);
};
