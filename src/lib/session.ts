import { getCookie, setCookie } from "@tanstack/react-start/server";
import { getIronSession } from "iron-session";
import type { SessionUser } from "#/lib/auth";
import { assertSessionSecret } from "#/lib/config";

export type AppSessionData = {
	user?: SessionUser;
	/** OIDC ID token - server-only, used for logout id_token_hint. Never send to client. */
	idToken?: string;
	oauth?: {
		codeVerifier: string;
		state: string;
		nonce: string;
	};
};

const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours

function sessionOptions() {
	return {
		cookieName: "neuland-hr-session",
		password: assertSessionSecret(),
		ttl: SESSION_TTL_SECONDS,
		cookieOptions: {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax" as const,
			path: "/",
			maxAge: SESSION_TTL_SECONDS,
		},
	};
}

export async function getAppSession() {
	const session = await getIronSession<AppSessionData>(
		{ read: getCookie, write: setCookie },
		sessionOptions(),
	);

	return {
		get data(): AppSessionData {
			return {
				user: session.user,
				idToken: session.idToken,
				oauth: session.oauth,
			};
		},
		async update(data: Partial<AppSessionData>) {
			if ("user" in data) session.user = data.user;
			if ("idToken" in data) session.idToken = data.idToken;
			if ("oauth" in data) session.oauth = data.oauth;
			await session.save();
		},
		async clear() {
			session.destroy();
		},
	};
}
