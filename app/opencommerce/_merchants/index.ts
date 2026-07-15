/* Curated import sources. Adding a merchant source = add a data file
 * here and list it below. No route or component changes required. */

import type { ImportSource } from '../_lib/types';
import { kaaniHotelsSource } from './kaanihotels';

export const curatedSources: ImportSource[] = [kaaniHotelsSource];
