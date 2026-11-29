/**
 * The marker-blind blame filter: git's textconv for scripts, run by plain
 * `node` on every version of a script that blame reads. Each line becomes its
 * words by `lineWords`, the function the locked editor compares lines with, so
 * the two can never disagree about what changed. The line count is kept, so
 * blame's line numbers are the file's. Not imported by anything: run it.
 *
 * approvals.ts wires it up. The same blame by hand, from the repository's root (`<vo-studio>` is where this package is):
 *
 *   printf '*.md diff=vostudiovo\n' > /tmp/vostudiovo-attributes
 *   git -c core.attributesFile=/tmp/vostudiovo-attributes \
 *       -c diff.vostudiovo.textconv='node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON <vo-studio>/editor/server/blame-filter.ts' \
 *       blame -M --textconv -- "<script>.md"
 */
import { readFileSync } from 'node:fs';
import { lineWords } from '../../src/doc/vo.ts';

process.stdout.write(readFileSync(process.argv[2], 'utf8').split('\n').map(lineWords).join('\n'));
