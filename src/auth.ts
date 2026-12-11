import NextAuth from "next-auth";
import Twitter from "next-auth/providers/twitter";
import { voterHash } from "@/lib/voter";

declare module "next-auth" {
  interface Session {
    voter?: string;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Twitter],
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 30 },
  callbacks: {
    // 로그인 순간에만 X 계정 ID를 해시로 바꾸고, 이름·프로필 사진·ID 원본은 토큰에서 버린다
    jwt({ token, account }) {
      if (account?.providerAccountId) {
        return { voter: voterHash(account.providerAccountId) };
      }
      return token;
    },
    session({ session, token }) {
      return {
        expires: session.expires,
        voter: typeof token.voter === "string" ? token.voter : undefined,
      } as typeof session;
    },
  },
});
