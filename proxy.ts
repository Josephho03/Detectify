import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";

const PROTECTED = ["/detect", "/history", "/account", "/admin"];

export async function proxy(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return new NextResponse("Supabase is not configured. Copy .env.example to .env.local.", { status: 503 });
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll(list: { name: string; value: string; options: CookieOptions }[]) {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });

  // getUser() checks the token with Supabase. getSession() only reads the cookie, which can be forged.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const login = req.nextUrl.clone();
    login.pathname = "/login";
    login.search = "";
    login.searchParams.set("redirectedFrom", req.nextUrl.pathname);
    const redirect = NextResponse.redirect(login);
    res.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  if (req.nextUrl.pathname.startsWith("/detect")) {
    await supabase.from("profiles").update({ updated_at: new Date().toISOString() }).eq("id", user.id);
  }
  return res;
}

export const config = { matcher: ["/detect/:path*", "/history/:path*", "/account/:path*", "/admin/:path*"] };
