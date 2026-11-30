import { Link, useLocation } from 'react-router-dom';

/** Any address the app has no page for. It covers the map (which stays mounted, a sibling of
 *  <Routes>), so a mistyped or made-up address never looks like a working page. On the server the
 *  edge nginx already answers such addresses with a 404 (infra/platform/edge/default.conf); this is
 *  for links followed inside the app and for the development server, which serves every path. */
export default function NotFoundRoute() {
  const { pathname } = useLocation();
  return (
    <div className="quan-ly-route bg-surface-2 p-0">
      <div data-slot="not-found" className="mx-auto flex max-w-[960px] flex-col gap-2 px-6 py-8 text-body">
        <h1 className="text-page font-semibold">Không tìm thấy trang</h1>
        <p className="text-ink-2">
          Địa chỉ <code>{pathname}</code> không tồn tại.
        </p>
        <p>
          <Link to="/">Về trang chủ</Link> · <Link to="/ban-do">Mở bản đồ</Link>
        </p>
      </div>
    </div>
  );
}
