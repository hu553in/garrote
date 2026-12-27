import handler, { createServerEntry } from '@tanstack/react-start/server-entry';

import { handleSiteRequest } from './lib/http';

export default createServerEntry({
  fetch: (request, opts) => handleSiteRequest(request, req => handler.fetch(req, opts)),
});
