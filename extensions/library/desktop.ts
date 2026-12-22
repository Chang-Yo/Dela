import type { AttachLibrary } from '../../host/library';
import { createLibrary, type LibrarySource } from './src';

export default createLibrary satisfies AttachLibrary<LibrarySource>;
