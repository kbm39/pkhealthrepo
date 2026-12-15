import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  // If Supabase sends a password-reset link to the site root (its fallback
  // when the redirect URL is not allow-listed), forward the code on.
  const { code } = await searchParams;
  if (code) redirect(`/reset-password?code=${encodeURIComponent(code)}`);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  redirect(user ? "/home" : "/login");
}
