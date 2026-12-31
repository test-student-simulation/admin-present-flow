/** 学生画面と見分けられるように、教員画面だけ配色を変える（globals.css の .admin-theme）。 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <div className="admin-theme contents">{children}</div>;
}
