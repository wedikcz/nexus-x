import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { api } from './_generated/api';

const http = httpRouter();

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': process.env.APP_URL || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

http.route({
  path: '/api/openapi.json',
  method: 'GET',
  handler: httpAction(async (ctx) => {
    const jsonString = await ctx.runQuery(api.gateway.spec, {});
    return new Response(jsonString, {
      status: 200,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    });
  }),
});

http.route({
  path: '/api/bridge',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const envelope = await request.json();
    const res = await ctx.runAction(api.gateway.bridge, { envelope });
    return new Response(JSON.stringify(res.body), {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    });
  }),
});

http.route({
  pathPrefix: '/api/',
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const res = await ctx.runAction(api.gateway.invoke, { method: 'GET', path: url.pathname });
    return new Response(JSON.stringify(res.body), {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    });
  }),
});

http.route({
  pathPrefix: '/api/',
  method: 'POST',
  handler: httpAction(async (_ctx, request) => {
    const url = new URL(request.url);
    return new Response(
      JSON.stringify({
        error: `Metoda POST není na ${url.pathname} podporována. Použijte /api/bridge, /api/missions nebo /api/debates.`,
      }),
      { status: 405, headers: { 'Content-Type': 'application/json', ...corsHeaders() } }
    );
  }),
});

export default http;
