import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { validate } from '../../lib/validate';
import { login } from './service';
import { appendCookies, isSecure, sessionCookies } from './session';

const LoginBody = z.object({ email: z.string().email(), password: z.string().min(1) });

/** The token goes into the HttpOnly session cookie only; the body carries the user. */
export async function loginHandler(req: FastifyRequest, reply: FastifyReply) {
  const { email, password } = validate(LoginBody, req.body);
  const { token, user } = await login(req.server, email, password);
  appendCookies(reply, sessionCookies(token, null, isSecure(req)));
  reply.header('cache-control', 'no-store');
  reply.send({ user });
}

export async function meHandler(req: FastifyRequest, reply: FastifyReply) {
  reply.send({ user: req.currentUser });
}
