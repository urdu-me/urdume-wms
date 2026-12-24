import { handleApiRequest, mapError } from '@/lib/app.js';
import { HttpError } from '@/lib/http.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    let body: Record<string, unknown> = {};

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const text = await request.text();
      if (text.length > 2 * 1024 * 1024) throw new HttpError(413, 'Requisição muito grande.');
      if (text.trim()) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new HttpError(400, 'JSON inválido.');
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new HttpError(400, 'Corpo da requisição deve ser um objeto JSON.');
        }
        body = parsed as Record<string, unknown>;
      }
    }

    const result = await handleApiRequest({
      method,
      pathname: url.pathname,
      searchParams: url.searchParams,
      cookieHeader: request.headers.get('cookie') || '',
      remoteAddress: (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local',
      body
    });

    return Response.json(result.body, { status: result.status, headers: result.headers });
  } catch (err) {
    const mapped = mapError(err);
    return Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
