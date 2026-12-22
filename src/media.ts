import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class MediaError extends Error {}

/** Duration of an audio/video file in seconds, via ffprobe. */
export async function probeDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { maxBuffer: 1024 * 1024 },
    );
    const duration = Number.parseFloat(stdout.trim());
    if (!Number.isFinite(duration)) throw new MediaError(`Could not parse duration of ${filePath}`);
    return duration;
  } catch (error) {
    if (error instanceof MediaError) throw error;
    throw new MediaError(`ffprobe failed for ${filePath}: ${(error as Error).message}`);
  }
}
