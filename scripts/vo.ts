/**
 * Voiceover takes from the command line.
 *
 *   vo-studio vo <video>   make every take of a video again from its recording, with the sound settings as they are now
 *
 * A take (public/vo/<video>/takes/<scene>.<id>.m4a) is what the VO chain (editor/server/vo-chain.ts) made of its
 * recording, kept beside it as <scene>.<id>.orig.<ext>. The settings are content/vo-chain.json, edited in the
 * editor's Sound dialog, whose Apply makes again only the takes other settings made. This makes every one. The
 * take in use (<scene>.m4a) is made again with its take, and alignments stay as they are: the chain keeps every
 * word where it was. A take from before the chain has no recording kept: its .m4a becomes it, the first time.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC } from '../editor/server/paths';
import { listLessons } from '../editor/server/lessons';
import { loadProject } from '../editor/server/project';
import { loudness, remakeTakes } from '../editor/server/vo-chain';

const lesson = process.argv[2];
if (!lesson || !/^[A-Za-z0-9_-]+$/.test(lesson)) {
  console.error('Usage: vo-studio vo <video>');
  process.exit(2);
}
const dir = join(PUBLIC, 'vo', lesson);

const main = async () => {
  await loadProject();
  const videos = listLessons().map((l) => l.id);
  if (!videos.includes(lesson)) {
    console.error(`No video ${lesson}. Videos: ${videos.join(', ') || 'none yet'}.`);
    process.exit(2);
  }
  if (!existsSync(join(dir, 'takes'))) {
    console.error(`No takes for ${lesson} (${join(dir, 'takes')}).`);
    process.exit(2);
  }
  const { made, failed } = await remakeTakes(lesson, true);
  for (const t of made) console.log(`  ${t.scene} ${t.id}${t.inUse ? ' (in use)' : ''}: ${(await loudness(join(dir, 'takes', `${t.scene}.${t.id}.m4a`))).toFixed(1)} LUFS`);
  for (const t of failed) console.error(`  ${t.scene} ${t.id}: not made again: ${t.error}`);
  if (failed.length) process.exitCode = 1;
  for (const f of readdirSync(dir)) {
    const scene = /^([A-Za-z0-9_-]+)\.m4a$/.exec(f)?.[1];
    if (scene && !made.some((t) => t.scene === scene && t.inUse) && !failed.some((t) => t.scene === scene))
      console.warn(`  ${scene}: the take in use isn't one of its takes, and its recording isn't kept here: record it again for these settings.`);
  }
};
main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
