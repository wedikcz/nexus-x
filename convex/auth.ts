import { convexAuth } from '@convex-dev/auth/server';
import Google from '@auth/core/providers/google';
import { Email } from '@convex-dev/auth/providers/Email';
import type { MutationCtx, QueryCtx } from './_generated/server';

export const { auth, signIn, signOut, store } = convexAuth({
  providers: [
    Google,
    Email({
      id: 'email-otp',
      maxAge: 15 * 60,
      async sendVerificationRequest({ identifier, token }) {
        // Production transactional email provider (Resend / SMTP configured via ENV)
        if (!process.env.RESEND_API_KEY) {
          throw new Error('RESEND_API_KEY není nakonfigurován pro odeslání OTP kódu.');
        }
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: process.env.AUTH_EMAIL_FROM || 'nexus@example.com',
            to: identifier,
            subject: 'NEXUS X OS — Jednorázový přihlašovací kód',
            text: `Váš přihlašovací kód: ${token} (platný 15 minut).`,
          }),
        });
      },
    }),
  ],
});

export type NexusRole = 'owner' | 'member' | 'viewer';

export async function requireIdentity(ctx: QueryCtx | MutationCtx): Promise<{ userId: string; role: NexusRole }> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error('Neautorizovaný přístup: přihlaste se přes e-mail OTP nebo Google.');
  }
  const roleClaim = (identity as Record<string, unknown>).role;
  const role: NexusRole = roleClaim === 'owner' || roleClaim === 'viewer' ? roleClaim : 'member';
  return { userId: identity.subject, role };
}
