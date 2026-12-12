// Sao chép thành web/config.js khi đã áp sql/001–003 lên Supabase. Chỉ dùng khóa CÔNG KHAI (anon). Không bao giờ đặt service_role ở đây.
export default { url: "https://<project-ref>.supabase.co", anonKey: "<khóa anon công khai>" };
