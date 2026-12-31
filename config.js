// تنظیمات اتصال به پایگاه دادهٔ ابری Supabase (این فایل عمومی است و داخل سایت قرار می‌گیرد)
// بعد از ساخت پروژه در Supabase، از بخش Project Settings > API این دو مقدار را جایگزین کنید:
// 1) SUPABASE_URL : همان Project URL (مثلاً https://abcdefgh.supabase.co)
// 2) SUPABASE_ANON_KEY : کلید anon public (شروع‌شونده با eyJ...) یا Publishable key (شروع‌شونده با sb_publishable_...)
// نکته: این کلید امن است چون دسترسی مستقیم به جداول قفل شده (RLS) و فقط از طریق توابع امن سرور کار می‌کند.
// کلید service_role یا رمز دیتابیس را هرگز اینجا نگذارید.

window.DARS_YAR_CONFIG = {
  SUPABASE_URL: "YOUR_SUPABASE_URL",
  SUPABASE_ANON_KEY: "YOUR_SUPABASE_ANON_KEY"
};
