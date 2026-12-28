import { handleApiRequest } from './proxyRouter.js';
const MAX_JSON_BODY_BYTES = 256 * 1024;
function requestHeaders(request) {
    const headers = {};
    request.headers.forEach((value, key) => { headers[key] = value; });
    // Marca que a limitação é feita pelo router compartilhado; não existe middleware
    // Express no runtime Vercel.
    headers['x-proxy-rate-limit-applied'] = 'false';
    return headers;
}
async function parseRequestBody(request) {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS')
        return undefined;
    const declaredLength = Number(request.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
        throw Object.assign(new Error('Payload excede o limite permitido.'), { statusCode: 413 });
    }
    if (!request.body) return undefined;
    const stream = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    try {
        while (true) {
            const { done, value } = await stream.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_JSON_BODY_BYTES) {
                await stream.cancel().catch(() => {});
                throw Object.assign(new Error('Payload excede o limite permitido.'), { statusCode: 413 });
            }
            text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
    } finally {
        stream.releaseLock();
    }
    if (!text) return undefined;
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json'))
        return text;
    try {
        return JSON.parse(text);
    }
    catch {
        throw Object.assign(new Error('JSON inválido.'), { statusCode: 400 });
    }
}
function responseFromRouter(result) {
    const headers = new Headers(result.headers);
    let body = null;
    if (result.body !== null && result.body !== undefined) {
        if (typeof result.body === 'string')
            body = result.body;
        else {
            if (!headers.has('content-type'))
                headers.set('content-type', 'application/json; charset=utf-8');
            body = JSON.stringify(result.body);
        }
    }
    return new Response(body, { status: result.status, headers });
}
export async function dispatchVercelRequest(request) {
    try {
        const body = await parseRequestBody(request);
        const url = new URL(request.url);
        const result = await handleApiRequest(`${url.pathname}${url.search}`, request.method, requestHeaders(request), body);
        return responseFromRouter(result);
    }
    catch (error) {
        const status = Number(error?.statusCode) || 500;
        return Response.json({
            success: false,
            code: status === 413 ? 'PAYLOAD_TOO_LARGE' : status === 400 ? 'BAD_REQUEST' : 'FUNCTION_ERROR',
            error: status >= 500 ? 'Falha interna na Function do Proxy.' : String(error?.message || 'Requisição inválida.'),
        }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
}
export const vercelRouterHandler = { fetch: dispatchVercelRequest };
