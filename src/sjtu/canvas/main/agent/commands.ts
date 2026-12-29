import { refreshAssignmentsTool } from './refresh-assignments';
import { linkCanvasSourceTool } from './link-source';
import { listCanvasCoursesTool } from './list-courses';
import { queryAssignmentsTool } from './query-assignments';
import { refreshCanvasCourseTool } from './refresh-course';
import { refreshCanvasCoursesTool } from './refresh-courses';
import { searchCanvasSourcesTool } from './search-sources';
import { getCanvasStatusTool } from './status';

export const canvasCommands = {
  get_canvas_status: getCanvasStatusTool,
  list_canvas_courses: listCanvasCoursesTool,
  search_canvas_sources: searchCanvasSourcesTool,
  refresh_assignments: refreshAssignmentsTool,
  query_assignments: queryAssignmentsTool,
  refresh_canvas_courses: refreshCanvasCoursesTool,
  refresh_canvas_course: refreshCanvasCourseTool,
  link_canvas_source: linkCanvasSourceTool,
};
