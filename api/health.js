import { handle, clientIp } from '../server/api.js';

export default {
  fetch: (request) => handle(request, { ip: clientIp(request) })
};
