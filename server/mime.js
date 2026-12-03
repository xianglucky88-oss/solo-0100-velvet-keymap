import {extname} from 'node:path';
const MIME = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json'};
export const mimeType = (name) => MIME[extname(name)];
