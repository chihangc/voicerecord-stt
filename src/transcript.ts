export interface SttWord {
  text: string;
  start: number;
  end: number;
  type?: string;
  speaker_id?: string | null;
  logprob?: number;
}

export interface SttResponse {
  text: string;
  language_code?: string;
  language_probability?: number;
  audio_duration_secs?: number;
  transcription_id?: string;
  words?: SttWord[];
  speaker_names?: Record<string, string> | null;
  [key: string]: unknown;
}

export interface TranscriptMeta {
  sourceFile: string;
  model: string;
  generatedAt?: Date;
}

export interface TranscriptTurn {
  speakerId: string;
  speakerLabel: string;
  start: number;
  end: number;
  text: string;
}

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/**
 * Build human readable speaker labels. Inferred names (from ElevenLabs
 * `speaker_names`) win; otherwise speakers are numbered in order of appearance.
 */
export function buildSpeakerLabels(
  words: SttWord[],
  speakerNames?: Record<string, string> | null,
): Map<string, string> {
  const ids: string[] = [];
  for (const word of words) {
    const id = word.speaker_id;
    if (id && !ids.includes(id)) ids.push(id);
  }
  const labels = new Map<string, string>();
  ids.forEach((id, index) => {
    const inferred = speakerNames?.[id];
    labels.set(id, inferred && inferred.trim() ? inferred.trim() : `Speaker ${index + 1}`);
  });
  return labels;
}

/** Group consecutive words spoken by the same speaker into turns. */
export function groupIntoTurns(words: SttWord[], labels: Map<string, string>): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const word of words) {
    const speakerId = word.speaker_id ?? 'speaker_unknown';
    const label = labels.get(speakerId) ?? 'Speaker';
    const previous = turns[turns.length - 1];
    if (previous && previous.speakerId === speakerId) {
      previous.text += word.text;
      previous.end = Math.max(previous.end, word.end);
      continue;
    }
    turns.push({
      speakerId,
      speakerLabel: label,
      start: word.start,
      end: word.end,
      text: word.text,
    });
  }
  for (const turn of turns) turn.text = turn.text.trim();
  return turns;
}

export function renderTranscript(response: SttResponse, meta: TranscriptMeta): string {
  const words = response.words ?? [];
  const labels = buildSpeakerLabels(words, response.speaker_names);
  const turns = groupIntoTurns(words, labels);
  const duration = response.audio_duration_secs;
  const speakers = [...labels.values()];

  const lines: string[] = [];
  lines.push(`# Transcript — ${meta.sourceFile.replace(/\.[^.]+$/, '')}`);
  lines.push('');
  lines.push(`- Source: \`${meta.sourceFile}\``);
  if (duration !== undefined) lines.push(`- Audio duration: ${formatTimestamp(duration)}`);
  if (response.language_code) {
    const probability =
      response.language_probability !== undefined
        ? ` (probability ${response.language_probability.toFixed(2)})`
        : '';
    lines.push(`- Detected language: ${response.language_code}${probability}`);
  }
  lines.push(`- Speakers: ${speakers.length}${speakers.length ? ` (${speakers.join(', ')})` : ''}`);
  lines.push(`- Transcription model: ${meta.model}`);
  lines.push(`- Generated: ${(meta.generatedAt ?? new Date()).toISOString()}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  if (turns.length === 0) {
    lines.push(response.text.trim() || '_No speech detected._');
  } else {
    for (const turn of turns) {
      lines.push(`[${formatTimestamp(turn.start)}] **${turn.speakerLabel}**: ${turn.text}`);
      lines.push('');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
