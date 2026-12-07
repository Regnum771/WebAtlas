# 09. Release, bảo mật, sao lưu và rollback (WebATLAS)

## 1. Mục đích

Tài liệu này là đầu ra của nhiệm vụ phụ trách release và chất lượng triển khai của WebATLAS, gồm bốn
sản phẩm theo tiêu chí KPI: mô tả môi trường triển khai (§2), release checklist kèm checklist bảo mật
và phân quyền (§3 đến §5), quy trình sao lưu, khôi phục, rollback (§6, §7), và xác nhận sẵn sàng (§9).
Thiết kế chi tiết của lối vào công khai nằm ở
[`superpowers/specs/2026-11-17-public-access-design.md`](superpowers/specs/2026-11-17-public-access-design.md)
(gọi tắt là "thiết kế truy cập công khai"); ở đây chỉ dẫn tới mục tương ứng và ghi tiêu chí đạt.

Tài liệu giả định hệ thống được phục vụ ở hai địa chỉ công khai:

| Địa chỉ | Phục vụ |
|---|---|
| `https://webatlas.datasphere.id.vn` | Ứng dụng bản đồ WebATLAS, API công khai, dịch vụ bản đồ GeoServer (chỉ đọc), Keycloak dưới `/auth` |
| `https://webatlas-catalogue.datasphere.id.vn` | GeoNode (danh mục bản đồ), sau cổng đăng nhập |

Mọi trạng thái ghi trong tài liệu là kết quả đo trực tiếp trên máy chủ `aircsrv15` ngày 2026-11-30,
kèm lệnh kiểm tra. Các phép đo được làm ở lối vào `192.168.88.15:4000`, đúng chỗ edge proxy của tổ chức
chuyển request tới. Những mục chỉ đo được từ internet (TLS, HSTS ở biên, khả năng truy cập công khai)
để ⚠️ cho tới khi edge proxy định tuyến hai địa chỉ trên; lúc 08:18 UTC, `webatlas.datasphere.id.vn`
vẫn trả 404 rỗng từ Cloudflare và `webatlas-catalogue.datasphere.id.vn` chưa có bản ghi DNS (§8).

Ký hiệu trạng thái: ✅ đạt, ❌ chưa đạt, ⚠️ đạt một phần hoặc còn chờ đo hay chờ quyết định, ➖ không áp
dụng cho lần release này.

## 2. Môi trường triển khai

### 2.1 Hai môi trường

| | Phát triển | Production (máy `aircsrv15`) |
|---|---|---|
| File Compose | `infra/docker-compose.yml` + `infra/docker-compose.platform.yml` | Hai file đó + `infra/docker-compose.server.yml` |
| API | `npm run dev` (`tsx watch`), cổng 3001 (13001 trên máy chủ, hiện không chạy) | systemd user service `webatlas-public-api`, `127.0.0.1:13010` |
| Web | Vite dev server, cổng 5173 | Bản build tĩnh `~/webatlas-data/public-web/current`, nginx `edge` phục vụ |
| File biến môi trường | `apps/api/.env`, `infra/.env` | `~/webatlas-data/public-api.env` (API công khai), `infra/.env` (stack) |
| Đăng nhập | Mật khẩu cục bộ và SSO qua `http://localhost:8180/auth/realms/webatlas` | Chỉ SSO qua `https://webatlas.datasphere.id.vn/auth/realms/webatlas` (`PASSWORD_LOGIN=off`) |
| Token WebATLAS | 12 giờ (mặc định) | 1 giờ (`JWT_EXPIRES_IN=1h`) |
| CSDL | **Dùng chung** CSDL `webatlas` và realm `webatlas` với production | CSDL `webatlas` trên `127.0.0.1:15432` |

Môi trường phát triển trên máy chủ chưa tách khỏi production: API phát triển (13001) dùng chung CSDL
và realm. Mọi migration chạy ở môi trường nào cũng là migration production (§3.3, S-24).

Mọi lệnh vận hành stack trên máy này dùng hàm:

```bash
cd ~/webatlas
stack() { docker compose -p webatlas -f infra/docker-compose.yml -f infra/docker-compose.platform.yml \
  -f infra/docker-compose.server.yml "$@"; }
```

Stack đọc cấu hình trực tiếp từ working tree `~/webatlas` (cấu hình edge, GeoNode, theme, mã API). Đổi
nhánh hay `git clean` trong thư mục này là thay đổi production; việc phát triển làm trong worktree
riêng.

### 2.2 Thành phần production

| Service | Image | Vai trò | Kiểm tra sức khoẻ | Cổng trên máy chủ |
|---|---|---|---|---|
| `edge` | `nginx:1.27-alpine` | Lối vào duy nhất cho máy khác: web tĩnh, chuyển `/api/`, `/geoserver/` (chỉ dịch vụ bản đồ), `/auth/` | `GET /healthz` (healthcheck Docker) | `0.0.0.0:4000` (network host) |
| API công khai | Node 22, `tsx src/start.ts` trong `~/webatlas/apps/api` | Fastify, OIDC với Keycloak, rate limit 100 request/phút/IP | `GET /health` (chỉ nội bộ, không kiểm CSDL) | `127.0.0.1:13010` |
| `db` | `postgis/postgis:16-3.4` | CSDL `webatlas`, `geonode`, `geonode_data`, `webatlas_mosaic_index` | `pg_isready` | `127.0.0.1:15432` |
| `geoserver` | `geonode/geoserver:2.28.5-latest` | Dịch vụ bản đồ WMS, WFS, WMTS; WCS cho API; WPS tắt | không có | `127.0.0.1:18081` |
| `keycloak` | `quay.io/keycloak/keycloak:26.4` | Đăng nhập một lần, realm `webatlas`, dưới `/auth` | Endpoint health bật (`KC_HEALTH_ENABLED`), không có healthcheck Docker | `127.0.0.1:8180` |
| `django`, `celery`, `geonode` (nginx) | `geonode/geonode:5.0.3`, `geonode/nginx:1.31.6-latest` | GeoNode | `django` có healthcheck | `127.0.0.1:18000` |
| `dagster-webserver`, `dagster-daemon`, `dagster-auth`, `dagster-frame` | `webatlas-orchestration`, `oauth2-proxy:v7.6.0`, `nginx` | Điều phối dữ liệu, chỉ qua SSH tunnel, cần vai trò realm `dieu-phoi` | không có | `127.0.0.1:3070` |
| `worker` | `webatlas-atlas-tools` | Xử lý dữ liệu (chuỗi thời gian, ImageMosaic) | không có | không publish |
| `redis` | `redis:7-alpine` | Hàng đợi GeoNode | không có | không publish |

Mọi container có `restart: unless-stopped` và dùng log `json-file`. Từ 2026-12-07, `/etc/docker/daemon.json`
giới hạn 20 MB × 3 tệp nén, áp dụng cho container tạo sau khi đặt (S-25). API công khai ghi `~/webatlas-data/logs/public-api.log` theo chế độ nối thêm, không xoay vòng.
Từ 2026-11-30, `loginctl enable-linger` đã bật nên API công khai tự khởi động sau khi máy khởi động lại.

### 2.3 Định tuyến ở lối vào 4000

Cấu hình: [`infra/platform/edge/default.conf`](../infra/platform/edge/default.conf). Edge proxy của tổ
chức kết thúc TLS rồi chuyển cả hai địa chỉ về `http://192.168.88.15:4000`; GeoNode đi qua tiền tố
`/catalogue/`.

| Đường dẫn | Đích | Ghi chú |
|---|---|---|
| `/`, `/ban-do`, `/print`, `/ho-so`, `/dang-nhap/xong`, `/du-lieu[/<key>]`, `/admin/users`, `/quan-ly[/<mục>]` | `index.html` của bản build | Danh sách phải khớp các `<Route>` trong `apps/web/src/app/App.tsx` |
| `/assets/…` | Tệp tĩnh có băm, cache 1 năm | |
| Địa chỉ khác | 404, trang "Không tìm thấy trang" | Không còn rơi về bản đồ |
| `/api/…` | API công khai `127.0.0.1:13010` | Không đệm body, timeout 300 giây, tối đa 2100 MB |
| `/geoserver/[<ws>/]{wms,wfs,ows}`, `/geoserver/gwc/service/{wmts,tms,wms}` | GeoServer, chỉ `GET`, `OPTIONS` | `service=WPS` hoặc `WCS` trả 403 |
| `/geoserver/…` còn lại (giao diện quản trị, REST) | 403 | |
| `/auth/realms/webatlas/…`, `/auth/resources/…` | Keycloak | |
| `/auth/…` còn lại (console quản trị, realm `master`) | 403 | |
| `/catalogue/…` | GeoNode (từ sau 30/11, §2.7); `/catalogue/geoserver/{web,rest,gwc/rest,j_spring_security_check}` 403 | Đường dẫn gốc của GeoNode (`/datasets`, `/account`, `/api/v2`…) chuyển hướng 307 về `/catalogue/…` |
| Cổng 4001 | GeoNode trên LAN, cùng các chặn GeoServer như trên | |
| `/healthz`, `/catalogue/healthz` | nginx trả `ok` | Cho probe của edge proxy |

### 2.4 Hiện trạng máy chủ (đo lúc 08:18 UTC ngày 2026-11-30)

| Hạng mục | Hiện trạng | Đánh giá |
|---|---|---|
| Mã nguồn đang chạy | `main` tại `82df707`; bản build web gắn `.commit` | ✅ |
| Cổng nghe trên mọi interface | Chỉ `0.0.0.0:4000`; 13010, 15432, 18000, 18081, 8180, 3070 trên `127.0.0.1` | ✅ |
| Cổng 4000 | Mở cho toàn LAN, chưa giới hạn về địa chỉ edge proxy | ⚠️ chờ địa chỉ IP từ quản trị viên |
| API công khai | `PASSWORD_LOGIN=off`, `JWT_EXPIRES_IN=1h`, `CORS_ORIGIN=https://webatlas.datasphere.id.vn`, `TRUST_PROXY=loopback`, issuer công khai | ✅ |
| Keycloak | Realm `webatlas` dưới `/auth`, chạy `start-dev` trên CSDL H2 nhúng | ⚠️ (S-14) |
| GeoServer | WPS tắt từ 2026-11-30; WCS bật cho API, công khai bị chặn | ✅ |
| GeoNode | Chỉ qua SSH tunnel; địa chỉ công khai, cổng đăng nhập chưa làm | ➖ chưa mở |
| Tài khoản WebATLAS | 9 (6 `admin`, 3 `viewer`); 0 nhóm quyền | ⚠️ (P-04) |
| Tài khoản Keycloak | 2: `demo`, `khach.demo` | ⚠️ (S-16) |
| Sao lưu | Không có script, cron hay bản sao lưu nào | ❌ (§6) |
| Giám sát | Healthcheck Docker cho `edge`, `db`, `django`; không có kênh báo động | ❌ |
| Dung lượng đĩa | `/` dùng 72% (còn 30 GB); `/home` dùng 98% (còn 33 GB) | ⚠️ |
| Khối lượng dữ liệu | Thư mục dữ liệu PostgreSQL 1,4 GB (`webatlas` 1142 MB, `geonode` 62 MB, `geonode_data` 45 MB, `webatlas_mosaic_index` 16 MB); `var/workspace-files` 3,4 GB; `var/timeseries` 274 MB; `var/terrain` 803 MB | |

### 2.5 Biến môi trường bắt buộc của API công khai

Tệp `~/webatlas-data/public-api.env` (quyền 600, ngoài Git; mẫu ở
[`infra/public/public-api.env.example`](../infra/public/public-api.env.example)).

| Biến | Giá trị production | Cơ chế chặn khi sai |
|---|---|---|
| `NODE_ENV` | `production` | |
| `DATABASE_URL`, `ASSISTANT_DATABASE_URL` | `postgres://…@localhost:15432/webatlas` | API dừng khi thiếu (`env.ts`, zod) |
| `JWT_SECRET` | Ngẫu nhiên, ≥ 16 ký tự | API dừng khi ngắn hơn |
| `JWT_EXPIRES_IN` | `1h` | Mặc định 12 giờ nếu thiếu |
| `PASSWORD_LOGIN` | `off` | Mặc định `on` nếu thiếu: mở lại đăng nhập mật khẩu |
| `CORS_ORIGIN`, `WEB_ORIGIN` | `https://webatlas.datasphere.id.vn` | |
| `OIDC_ISSUER_URL` | `https://webatlas.datasphere.id.vn/auth/realms/webatlas` | Sai thì đăng nhập SSO lỗi |
| `OIDC_BACKCHANNEL_URL` | `http://127.0.0.1:8180/auth/realms/webatlas` | Đổi mã, lấy khoá không ra internet |
| `TRUST_PROXY` | `loopback` | Sai thì rate limit tính theo địa chỉ của nginx |
| `PLATFORM_KEYCLOAK_URL`, `PLATFORM_*_INTERNAL_URL` | Địa chỉ công khai cho trình duyệt, địa chỉ nội bộ cho probe | |
| `PLATFORM_GEONODE_URL` | Đang chú thích lại cho tới khi GeoNode công khai (`https://webatlas-catalogue.datasphere.id.vn`) | Trang chủ hiện GeoNode là "Chưa kết nối" |
| `WORKSPACE_FILES_DIR`, `TERRAIN_DIR`, `FLOOD_FRAMES_DIR` | Thư mục dưới `~/webatlas/var` và `packages/atlas-data` | |

### 2.6 Nhật ký thay đổi ngày 2026-11-30

| Giờ (UTC) | Thay đổi | Kết quả |
|---|---|---|
| 07:36 | Edge chỉ trả `index.html` cho các trang có thật; địa chỉ khác trả 404 (`1fa08cb`); nạp lại nginx; build lại web | ✅ `/abcxyz` 404, các trang 200 |
| ~07:42 | GeoServer: `<enabled>false</enabled>` trong `wps.xml`, `POST /rest/reload` | ✅ WPS trả "Service WPS is disabled"; WMS, WFS, WCS, WMTS 200 |
| 07:46 | Merge `feat/public-access` vào `main` (`a753c22`); API công khai chạy từ `~/webatlas/apps/api` thay cho worktree, khởi động lại | ✅ `/api/platform/services` 200, SSO chuyển hướng đúng |
| ~07:48 | Ẩn liên kết GeoNode trên trang chủ (chú thích `PLATFORM_GEONODE_URL`) | ✅ |
| ~07:50 | Bật `loginctl enable-linger` (người dùng chạy) | ✅ `Linger=yes` |
| 07:57 | Đổi địa chỉ GeoNode thành `webatlas-catalogue.datasphere.id.vn` (`82df707`); client `geonode` trong Keycloak bỏ địa chỉ cũ | ✅ |
| ~08:02–08:12 | Kiểm tra bước 7 của thiết kế bằng tài khoản GeoNode không quản trị `step7-nonadmin` | ❌ phát hiện S-21 (§4.4) |

Bản trước khi đổi của từng tệp nằm ở `~/webatlas-data/rollback/2026-11-30/` (§7.5).

### 2.7 Nhật ký thay đổi ngày 2026-12-07

Sau 2026-11-30, `main` có thêm 16 commit: GeoNode được phục vụ ở
`https://webatlas.datasphere.id.vn/catalogue/` (cùng origin với WebATLAS, không có cổng đăng nhập) và
trên LAN ở `http://192.168.88.15:4001`; edge nghe thêm `0.0.0.0:4001`. Máy chủ chạy `main` `263c61b`
(bản build web `fac9169`). Địa chỉ công khai đã hoạt động. Các thay đổi trực tiếp trên máy chủ:

| Thay đổi | Kết quả |
|---|---|
| `rest.properties` của GeoServer đã siết từ 30/11 (chỉ `ROLE_ADMINISTRATOR`; người dùng thường chỉ `GET` style, layer, `sldservice`, `about`) | ✅ đã kiểm |
| Đổi mật khẩu vai trò `geonode_data`: CSDL, datastore `geonode/geonode_data`, `infra/.env`, tạo lại `django`, `celery`; tệp `geofence-datasource-ovr.properties` tự dựng lại khi tạo lại `geoserver` | ✅ mật khẩu cũ bị từ chối |
| Đổi mật khẩu quản trị GeoServer (`admin`), vai trò `webatlas` (superuser) và `webatlas_assistant`: ba mật khẩu đều còn là `change_me_dev`. Cập nhật `infra/.env`, `public-api.env`, `apps/api/.env`, datastore `basemap_pg`, `webatlas_water`; tạo lại `db`, `geoserver`, `django`, `celery`, `worker`; khởi động lại API | ✅ mật khẩu cũ bị từ chối; WFS cả ba datastore, GeoNode → REST GeoServer, API đều 200 |
| Keycloak realm `webatlas`: khoá tạm sau 5 lần sai (60 giây, tăng tới 15 phút), mật khẩu ≥ 12 ký tự, khác tên và email | ✅ (S-13) |
| 11 tài khoản `demo.*` và 7 nhóm quyền `[Demo] …` để trình diễn phân quyền (danh sách ngoài Git) | ✅ |
| Xoá tài khoản thử `step7-nonadmin` của GeoNode | ✅ (G-5) |
| Khoá 4 tài khoản quản trị dùng để kiểm thử (`verify-review@example.com`, `kiem.thu.*`, `tap.duot.*`); còn 3 quản trị đang hoạt động | ✅ (P-04) |

Nhánh `fix/release-security` (merge vào `main`, triển khai 07/12, xem dưới) gồm: phiên đăng nhập trong cookie `HttpOnly`
(S-17), chặn đường vào quản trị GeoServer qua GeoNode và bỏ header Basic, đóng relay `/proxy/` (S-23),
HSTS cho trang tĩnh (S-03), ghim image (S-08), release từ checkout riêng có rollback (R-14, R-15), giám
sát (S-26), xoay vòng log (S-25), rà soát tài khoản hằng tháng (P-09), PostGIS riêng cho phát triển
(S-24). Bản trước khi đổi nằm ở `~/webatlas-data/rollback/2026-12-07/`.

Triển khai ngày 07/12 (08:59–09:11 UTC), `main` `61e6aa5` rồi `fe9beb8`:

| Bước | Kết quả |
|---|---|
| `~/webatlas` lên `main`; `OIDC_POST_LOGOUT_REDIRECT_URI` vào `public-api.env`; `release.sh` tạo `~/webatlas-release`, dựng web, khởi động lại API | ✅ API chạy từ `~/webatlas-release/apps/api`; bản build trước `fac9169` được giữ |
| Tạo lại `edge`, `geoserver`, `django`, `celery`, `geonode`, `keycloak`, `redis` | ✅ mọi kiểm tra của `watch.sh` đạt; mọi người đăng xuất một lần |
| Cài `webatlas-watch`, `webatlas-logrotate`, `webatlas-account-review` (systemd user timer) | ✅ |
| GeoNode lưu địa chỉ cũ `http://localhost:8000` (27 dataset, 626 link, bản đồ): `manage.py migrate_baseurl` sang `https://webatlas.datasphere.id.vn/catalogue`; sao lưu CSDL `geonode` trước | ✅ trình xem bản đồ nhận đúng địa chỉ lớp |
| Trình xem của GeoNode tải ~80 tệp script; lớp chặn tần suất của Cloudflare trả 429 khi tệp chưa có trong cache của Cloudflare. Edge phục vụ thẳng `/static/` (bỏ chuyển hướng) | ✅ khi cache đã có (0 lần 429); ⚠️ lần tải đầu sau khi cache hết hạn vẫn có thể bị 429: nhờ quản trị viên miễn `/static/`, `/catalogue/static/` khỏi giới hạn |
| Đăng xuất một lần: WebATLAS → Keycloak → GeoNode (`/catalogue/account/logout/?next=/`); GeoNode → WebATLAS `?dang-xuat=1` | ✅ kiểm bằng Chrome |
| Menu tài khoản, popover, danh sách chọn lên z-index 210 (trước 60, mở dưới trang chủ) | ✅ |
| Diễn tập rollback: `release.sh rollback` về `263c61b` (web đổi chỗ, không dựng lại) rồi `release.sh fe9beb8` | ✅ 4 giây về, 10 giây lên lại; API 200 suốt |
| PostGIS phát triển (`webatlas-dev-db-1`, 15433) và realm `webatlas-dev` | ✅ production vẫn 41 migration |

## 3. Release checklist

Bảng dưới đây dùng làm biên bản cho mỗi lần release. Cột "30/11" là trạng thái của lần đưa lên ngày
2026-11-30.

### 3.1 Chuẩn bị

| Mã | Hạng mục | Cách kiểm | 30/11 |
|---|---|---|:---:|
| R-01 | Mã nguồn release là commit đã merge vào `main`; working tree `~/webatlas` sạch | `git status --porcelain` rỗng | ✅ `82df707`; chỉ còn tài liệu này chưa commit |
| R-02 | Test API đạt | `npm run test:api` | ✅ 1017 đạt, 1 bỏ qua |
| R-03 | Test web đạt | `npm run test:web` | ✅ 1707/1707 |
| R-04 | Biên dịch kiểu không lỗi | `npx tsc --noEmit -p apps/web`, `-p apps/api` | ✅ 0 lỗi |
| R-05 | Lint không lỗi | `npm run lint:web` | ✅ 0 lỗi, 12 cảnh báo |
| R-06 | Danh sách trang trong `default.conf` khớp `App.tsx` | So hai danh sách | ✅ |
| R-07 | Có biên bản release: commit, migration mới, biến môi trường mới | §2.6 | ✅ |
| R-08 | Ghi điểm rollback: SHA, bản sao file cấu hình sẽ đổi | §7.5 | ✅ |
| R-09 | Sao lưu đầy đủ và diễn tập khôi phục đạt trong 24 giờ trước release | §6 | ❌ chưa có sao lưu |
| R-10 | Đủ dung lượng đĩa | `df -h / /home` | ⚠️ `/home` còn 33 GB |

### 3.2 Build

| Mã | Hạng mục | Cách kiểm | 30/11 |
|---|---|---|:---:|
| R-11 | Build web từ commit release | `infra/public/build-web.sh` chạy trong checkout của commit đó | ✅ |
| R-12 | Bản build không trỏ về `localhost` | Script tự từ chối nếu thấy `localhost:3001` hoặc `:8080` | ✅ |
| R-13 | Bản build ghi commit | `cat ~/webatlas-data/public-web/current/.commit` | ✅ |
| R-14 | Bản build trước được giữ để rollback | `build-web.sh` giữ `previous/`; `rollback-web.sh` đổi chỗ current/previous | ✅ diễn tập 07/12 |
| R-15 | API chạy từ một commit cố định | `infra/public/release.sh <commit>`: API và bản build web từ `~/webatlas-release`; `release.sh rollback` về release trước, `release.sh status` | ✅ diễn tập 07/12 (§2.7) |

### 3.3 Migration

| Mã | Hạng mục | Cách kiểm | 30/11 |
|---|---|---|:---:|
| R-16 | Liệt kê migration mới | `ls apps/api/src/db/migrations`; so `select count(*) from pgmigrations` (đang 41) | ✅ không có migration mới |
| R-17 | Sao lưu CSDL ngay trước migrate | §6 | ➖ (không có migration); sẽ ❌ ở lần có migration |
| R-18 | Biết migration nào có `down` làm mất dữ liệu | Ví dụ migration 25 (`managing_unit`), [`runbooks/permissions-and-groups.md`](runbooks/permissions-and-groups.md) | ✅ |
| R-19 | Chạy migration | `npm run migrate` với `DATABASE_URL` của CSDL `webatlas` | ➖ |

### 3.4 Chuyển runtime

| Mã | Hạng mục | Cách kiểm | 30/11 |
|---|---|---|:---:|
| R-20 | Bản build web mới vào chỗ bằng cách đổi tên thư mục (không có lúc nửa vời) | `build-web.sh` | ✅ |
| R-21 | Khởi động lại API | `systemctl --user restart webatlas-public-api`, rồi `curl -fsS http://127.0.0.1:13010/health` | ✅ |
| R-22 | Đổi cấu hình edge: kiểm cú pháp rồi nạp lại | `docker exec webatlas-edge-1 nginx -t && docker exec webatlas-edge-1 nginx -s reload` | ✅ |
| R-23 | Tạo lại container: đã kiểm tra container đó có ghi vào hệ thống tệp của chính nó không | Thêm `tmpfs` hoặc volume trên `/home` trước khi tạo lại (Keycloak đã từng lặp khởi động ngày 2026-11-17) | ➖ không tạo lại container |
| R-24 | Log 10 phút đầu không có lỗi | `docker logs --since 10m webatlas-edge-1`, `tail ~/webatlas-data/logs/public-api.log` | ✅ |

### 3.5 Nghiệm thu sau release

Cột "Lối vào 4000" là kết quả trên `192.168.88.15:4000`; cột "Công khai" là kết quả qua địa chỉ
`https://webatlas.datasphere.id.vn`, chỉ đo được khi edge proxy đã định tuyến.

| Mã | Hạng mục | Tiêu chí đạt | Lối vào 4000 | Công khai |
|---|---|---|:---:|:---:|
| N-01 | Các trang của ứng dụng tải được | `/`, `/ban-do`, `/quan-ly/nguoi-dung` trả 200 | ✅ | ⚠️ |
| N-02 | Địa chỉ không tồn tại | 404 "Không tìm thấy trang", không phải bản đồ | ✅ | ⚠️ |
| N-03 | Bản đồ nền và lớp hệ thống hiển thị | WMTS trả `image/png`; WMS `GetCapabilities` 200 | ✅ | ⚠️ |
| N-04 | Đăng nhập SSO, đăng xuất | `/api/auth/oidc/login` chuyển tới Keycloak công khai; quay lại `/dang-nhap/xong` | ✅ chuyển hướng đúng | ⚠️ cần người dùng thao tác |
| N-05 | Đăng nhập mật khẩu bị tắt | `POST /api/auth/login` trả như không tồn tại | ✅ | ⚠️ |
| N-06 | Quản trị: tạo nhóm quyền, gán người dùng | Theo [`runbooks/permissions-and-groups.md`](runbooks/permissions-and-groups.md) | ⚠️ cần người dùng thao tác | ⚠️ |
| N-07 | Phân tích: thống kê raster, độ dốc và hướng dốc | Kết quả hiện trên bản đồ | ⚠️ | ⚠️ |
| N-08 | Xuất bản đồ PNG ở trang in | Tệp tải về mở được (dịch vụ bản đồ cùng origin) | ⚠️ | ⚠️ |
| N-09 | Đường dẫn bị chặn | GeoServer `web/`, `rest/`, WPS; Keycloak `/auth/admin/`, `/auth/realms/master/` trả 403 | ✅ | ⚠️ |
| N-10 | Theo dõi 30 đến 60 phút sau chuyển | Không có 5xx bất thường trong log edge và API | ✅ 07:36–08:20: 0/427 request 5xx ở edge, 0 lỗi trong log API | ⚠️ |

### 3.6 Sau release

Sau nghiệm thu: cập nhật §2.6 và §7.5, chuyển bản sao cấu hình cũ vào `~/webatlas-data/rollback/<ngày>/`,
và báo cho người dùng tải lại trang nếu quyền hay menu thay đổi (trình duyệt chỉ đọc quyền lúc đăng nhập
và lúc tải lại).

## 4. Checklist bảo mật

### 4.1 Cấu hình và kênh truyền

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| S-01 | Chỉ cổng 4000 nghe trên mọi interface; mọi service khác bind `127.0.0.1` | `ss -ltn`; phần `ports` của Compose | ✅ |
| S-02 | Cổng 4000 chỉ nhận request từ edge proxy; nginx chỉ tin `X-Forwarded-For` từ edge | `allow`/`deny`, `set_real_ip_from` trong `default.conf` | ⚠️ đang tin mọi dải private; chờ IP edge (bước 8) |
| S-03 | TLS kết thúc ở edge; HSTS | API và trang tĩnh (`static-headers.inc`) gửi `Strict-Transport-Security: max-age=15552000; includeSubDomains` | ✅ |
| S-04 | Header bảo mật | Trang tĩnh: `nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`; API: helmet (CSP, COOP, CORP, `nosniff`) | ✅ |
| S-05 | CORS chỉ cho địa chỉ công khai | `CORS_ORIGIN=https://webatlas.datasphere.id.vn` | ✅ |
| S-06 | Bí mật không nằm trong Git; file env quyền 600 | `infra/.env`, `apps/api/.env` trong `.gitignore`; `public-api.env` ngoài repo; cả ba quyền 600 | ✅ |
| S-07 | Địa chỉ không tồn tại không lộ ứng dụng | 404 ở edge | ✅ |
| S-08 | Image ghim phiên bản | `geonode/geoserver` và `geonode/nginx` ghim digest đang chạy; `geonode/geoserver_data` (chỉ dùng khi cài mới) chưa ghim | ✅ |
| S-28 | Không còn mật khẩu mặc định | Quản trị GeoServer, vai trò PostgreSQL `webatlas` (superuser) và `webatlas_assistant` là `change_me_dev` tới 2026-12-07, đã đổi (§2.7). GeoNode và GeoServer không còn nhận mật khẩu superuser (nhánh `fix/release-security`) | ✅ |

### 4.2 Xác thực và phiên

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| S-09 | Đăng nhập mật khẩu tắt trên API công khai; chỉ SSO | `PASSWORD_LOGIN=off` | ✅ |
| S-10 | Token WebATLAS 1 giờ | `JWT_EXPIRES_IN=1h` | ✅ |
| S-11 | Giới hạn tần suất theo địa chỉ client thật | `@fastify/rate-limit` 100/phút; `TRUST_PROXY=loopback` | ✅ |
| S-12 | Tự đăng ký tắt; tài khoản SSO mới chỉ nhận vai trò `viewer`; liên kết theo email chỉ khi Keycloak đã xác minh email | `registrationAllowed=false`; `auth/sso.ts` | ✅ |
| S-13 | Khoá tạm tài khoản khi đoán mật khẩu; chính sách mật khẩu | Keycloak: khoá sau 5 lần sai, 60 giây tăng tới 15 phút; `length(12) and notUsername and notEmail and maxLength(128)` (2026-12-07, cả trong `webatlas-realm.json`) | ✅ |
| S-14 | Keycloak chạy chế độ production trên CSDL bền | Đang `start-dev --import-realm`, CSDL H2 trong `~/webatlas-data/keycloak_data` | ❌ |
| S-15 | Console quản trị Keycloak chỉ qua SSH tunnel | `/auth/admin/`, `/auth/realms/master/` trả 403 ở edge | ✅ |
| S-16 | Không còn tài khoản dùng chung | Keycloak có `demo` (tài khoản phát triển, mật khẩu trong `infra/.env`) và `khach.demo` (khách) | ⚠️ chờ quyết định |
| S-17 | Token không đọc được từ script trên trang | Cookie `__Host-webatlas_session`, `__Host-webatlas_idt` (`HttpOnly`, `SameSite=Lax`); `localStorage` chỉ còn gợi ý cách đăng nhập; yêu cầu ghi phải có header `X-WebAtlas-Request`. Còn lại: script cùng origin (nội dung GeoNode) vẫn gọi API thay người dùng khi trang đang mở | ✅ kiểm bằng Chrome 07/12 |

### 4.3 Dữ liệu và dịch vụ bản đồ

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| S-18 | GeoServer công khai chỉ dịch vụ bản đồ, chỉ đọc | `geoserver-read.inc`: `GET`/`OPTIONS`; REST, giao diện quản trị 403 | ✅ |
| S-19 | WPS tắt ở chính GeoServer; WCS bị chặn công khai | `wps.xml`; `service=wcs` trả 403 ở edge | ✅ |
| S-20 | Lớp bị ẩn không lộ qua WMS, WFS, WMTS | Ẩn danh và người dùng thường đều nhận `LayerNotDefined` hoặc lỗi | ✅ |

### 4.4 GeoNode (trước khi mở `webatlas-catalogue.datasphere.id.vn`)

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| S-21 | Người dùng GeoNode đã đăng nhập (không phải quản trị) không đọc, không sửa được cấu hình GeoServer | `security/rest.properties` cho `IS_AUTHENTICATED_FULLY` đọc và ghi `/rest/workspaces/**`, `/rest/layers/**`, `/rest/styles/**`, `/rest/imports/**`. Đo ngày 30/11: đọc được thông số kết nối CSDL `geonode_data` (mật khẩu mã hoá `crypt1`, khoá cố định nên giải được), tạo được datastore (201), sửa được cấu hình lớp riêng tư (200). Sửa: `rest.properties` chỉ cho `ROLE_ADMINISTRATOR` (30/11), mật khẩu `geonode_data` đổi (07/12), edge chặn `web`, `rest`, `gwc/rest`, `j_spring_security_check` và bỏ header Basic qua GeoNode (nhánh `fix/release-security`) | ✅ |
| S-22 | `/proxy/` không chạm được địa chỉ nội bộ | `is_safe_url` chặn loopback và dải private; 6 địa chỉ nội bộ đều 403; đăng ký dịch vụ từ xa với địa chỉ nội bộ bị từ chối | ✅ |
| S-23 | `/proxy/` không là open relay | `webatlas_bridge/apps.py` làm rỗng `PROXY_ALLOWED_*_NEEDLES` sau khi `geonode_mapstore_client` thêm vào: chỉ còn `PROXY_ALLOWED_HOSTS` và dịch vụ đã đăng ký. Kiểm 07/12: host ngoài 403, GeoServer của mình 200 | ✅ |

### 4.5 Hạ tầng

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| S-24 | Production tách khỏi phát triển | Vai trò PostgreSQL là của cả cluster (migration 8 đặt mật khẩu `webatlas_assistant`), nên phát triển có cluster riêng: `webatlas-dev-db-1` (`infra/docker-compose.dev-server.yml`, 127.0.0.1:15433, 41 migration) và realm `webatlas-dev`; cấu hình sẵn ở `~/webatlas-data/apps-api.env.dev`. `apps/api/.env` trên máy chủ **vẫn trỏ production**: các lệnh `npm run atlas:*` đọc tệp này để nạp dữ liệu, đổi tệp là đổi cách nạp dữ liệu production | ⚠️ chờ quyết định đổi `apps/api/.env` |
| S-25 | Xoay vòng log | Docker: `daemon.json` 20 MB × 3; mọi container đã nhận trừ `dagster-*` (không tạo lại, xem S-27). `public-api.log`, `ops.log`: `webatlas-logrotate.timer` hằng ngày | ✅ trừ `dagster-*` |
| S-26 | Phát hiện service dừng, đĩa sắp đầy | `webatlas-watch.timer` mỗi 5 phút (`infra/ops/watch.sh`): container, API, edge, GeoServer, Keycloak, GeoNode, địa chỉ công khai, dung lượng `/` và `/home`; báo khi hỏng, khi hết, nhắc lại mỗi 6 giờ. Kênh báo (webhook hoặc Telegram, `~/webatlas-data/ops.env`) chưa chọn: hiện chỉ ghi `~/webatlas-data/logs/ops.log` | ⚠️ chờ kênh báo |
| S-27 | Container không ghi vào root disk khi tạo lại | Rà ngày 07/12: Keycloak (`lib/quarkus`, dựng lại mỗi lần khởi động) và GeoServer (log, temp của Tomcat, ~60 MB) không giữ dữ liệu. **Dagster giữ lịch sử chạy (`history/`, 3,4 GB) và lịch (`schedules/`) trong lớp ghi của container `dagster-daemon`**, chỉ `storage/` là volume: tạo lại container là mất lịch sử, và giao diện Dagster (container khác) không thấy các lần chạy đó | ❌ không tạo lại `dagster-*` trước khi chuyển hai thư mục ra volume |
| S-29 | Log container không chứa bí mật | Entrypoint của GeoNode in `POSTGRES_PASSWORD`, `DATABASE_URL`, `GEODATABASE_URL`; entrypoint của GeoServer in mật khẩu `geonode_data`. Nhánh `fix/release-security` bỏ mật khẩu superuser khỏi hai container đó; hai mật khẩu còn lại vẫn in ra. Đọc log cần quyền nhóm `docker` (tương đương root, cũng đọc được biến môi trường) | ⚠️ không đưa `docker logs` vào báo cáo hay gói chuyển máy |

Docker tự thêm luật iptables cho cổng publish nên firewall của máy không chặn được các cổng này. Việc
đóng cổng làm ở phần `ports` của Compose (bind `127.0.0.1`) và ở `default.conf` của edge.

## 5. Checklist phân quyền

### 5.1 Vai trò và nhóm quyền

| Hệ thống | Vai trò | Được làm |
|---|---|---|
| WebATLAS | `admin` | Mọi việc ở mọi đơn vị, không cần thuộc nhóm; tạo, sửa, xoá nhóm quyền |
| WebATLAS | `viewer` | Xem lớp hệ thống (công khai theo thiết kế); quyền ghi chỉ đến từ nhóm |
| WebATLAS | Nhóm quyền | `feature.create/update/delete`, `map.import`, `submission.review`, `users.manage`, `dictionary.manage` trên một tập đơn vị (VN → tỉnh → xã); quyền cộng dồn theo nhóm |
| Keycloak | Vai trò realm `dieu-phoi` | Vào Dagster |
| GeoNode | Superuser (`admin`) | Quản trị GeoNode |
| GeoNode | `contributors`, `registered-members` | Mặc định cho mọi tài khoản GeoNode, gồm tài khoản SSO |

Mô hình chi tiết ở [`runbooks/permissions-and-groups.md`](runbooks/permissions-and-groups.md).

### 5.2 Điểm kiểm soát

| Mã | Hạng mục | Căn cứ | Trạng thái |
|---|---|---|:---:|
| P-01 | API tự kiểm quyền, không dựa vào việc web ẩn menu | `apps/api/src/authz`; test API | ✅ |
| P-02 | Quyền chỉ cấp qua nhóm; `users.manage` không leo thang được | Runbook phân quyền | ✅ |
| P-03 | Tài khoản SSO mới là `viewer`; tài khoản bị khoá không đăng nhập được | `auth/sso.ts` (`refused: 'inactive'`) | ✅ |
| P-04 | Số tài khoản `admin` tối thiểu | Ngày 07/12 khoá 4 tài khoản quản trị dùng để kiểm thử; còn 3 quản trị đang hoạt động (`admin@example.com`, `demo@webatlas.local`, `demo.quantri@webatlas.local`) | ✅ |
| P-05 | Dagster chỉ cho vai trò `dieu-phoi` | `--allowed-role=dieu-phoi` ở oauth2-proxy | ✅ |
| P-06 | Lớp riêng tư của GeoNode do GeoServer tự thi hành quyền | GeoFence; đo ngày 30/11 | ✅ |
| P-07 | Danh mục chưa xuất bản chỉ qua proxy của API, có kiểm quyền | `/api/catalogue/:id/wms` | ✅ |
| P-08 | Người dùng GeoNode thường không có quyền quản trị GeoServer | Như S-21 | ✅ |
| P-09 | Rà soát định kỳ tài khoản và vai trò | `webatlas-account-review.timer` ngày 1 hằng tháng (`infra/ops/account-review.sh`): báo cáo vào `~/webatlas-data/reports/`. Lần đầu 07/12: 3 quản trị đang hoạt động | ✅ |

## 6. Sao lưu và khôi phục

### 6.1 Hiện trạng

**WebATLAS chưa có sao lưu.** Không có script, không có cron hay systemd timer, không có thư mục sao lưu
(kiểm ngày 30/11: `crontab -l` trống, `systemctl --user list-timers` không có mục WebATLAS). Mọi dữ liệu
dưới đây hiện chỉ có một bản, trên ổ `/home` đang dùng 98%.

### 6.2 Dữ liệu cần sao lưu

| Dữ liệu | Vị trí | Dung lượng | Cách sao lưu đề xuất |
|---|---|---|---|
| CSDL `webatlas` (lớp, phiên bản, người dùng, nhóm quyền, kịch bản) | `db`, thư mục `~/webatlas-data/db_data` | 1142 MB | `pg_dump -Fc` |
| CSDL `geonode`, `geonode_data`, `webatlas_mosaic_index` | `db` | 62 MB, 45 MB, 16 MB | `pg_dump -Fc` từng CSDL |
| Vai trò và quyền của cụm PostgreSQL | `db` | | `pg_dumpall --globals-only` |
| Keycloak (realm, người dùng, secret của client) | `~/webatlas-data/keycloak_data` (H2) | 1,7 MB | `tar` khi Keycloak dừng, hoặc `kc.sh export` |
| Thư mục dữ liệu GeoServer (lớp, style, GeoFence, `rest.properties`, `wps.xml`) | `~/webatlas-data/geonode_geoserver_data` | 37 MB | `tar` |
| Tệp người dùng tải lên | `~/webatlas/var/workspace-files` | 3,4 GB | `tar` hoặc `rsync` |
| Chuỗi thời gian (granule ImageMosaic) | `~/webatlas/var/timeseries` | 274 MB | `tar` |
| Dữ liệu địa hình | `~/webatlas/var/terrain` | 803 MB | Dựng lại được (`atlas:build`), sao lưu nếu đủ chỗ |
| Cấu hình | `infra/.env`, `apps/api/.env`, `~/webatlas-data/public-api.env`, `~/.config/systemd/user/webatlas-public-api.service` | | Chép vào kho bí mật |
| Bản build web | `~/webatlas-data/public-web` | 3,4 MB | Dựng lại từ Git (`build-web.sh`) |
| Dagster | `~/webatlas-data/dagster_home` | 376 KB | `tar` |

`geonode_statics` (197 MB) do GeoNode tự sinh lại, không cần sao lưu. Redis chỉ giữ hàng đợi.

### 6.3 Quy trình đề xuất (chưa triển khai, chưa diễn tập)

```bash
BK=~/backups/webatlas/backup_$(date -u +%Y%m%d_%H%M%S); mkdir -p "$BK"; chmod 700 "$BK"
for db in webatlas geonode geonode_data webatlas_mosaic_index; do
  docker exec webatlas-db-1 pg_dump -U webatlas -Fc "$db" > "$BK/$db.dump"
done
docker exec webatlas-db-1 pg_dumpall -U webatlas --globals-only > "$BK/globals.sql"
tar -C ~/webatlas-data -cf "$BK/geoserver_data.tar" geonode_geoserver_data
tar -C ~/webatlas/var -cf "$BK/var.tar" workspace-files timeseries
(cd "$BK" && sha256sum * > SHA256SUMS)
```

Keycloak dùng H2 nên chỉ sao lưu an toàn khi container dừng (vài giây gián đoạn đăng nhập). Chuyển
Keycloak sang PostgreSQL (S-14) thì sao lưu chung với `pg_dump` ở trên.

Mỗi bản khoảng 5 GB; `/home` còn 33 GB nên chỉ giữ được 2 đến 3 bản trên máy và cần nơi lưu ngoài máy.
Diễn tập khôi phục: `pg_restore` vào một container `postgis/postgis:16-3.4` tạm, so số dòng các bảng
chính, giải nén tar ra thư mục tạm và so số tệp.

### 6.4 Lịch và mục tiêu đề xuất

| Loại | Thời điểm | Lưu giữ | Trạng thái |
|---|---|---|:---:|
| Định kỳ | Hằng ngày 02:00 | 3 bản gần nhất | ❌ |
| Diễn tập khôi phục | Ngày 1 hằng tháng | Log trong thư mục backup | ❌ |
| Trước thay đổi | Ngay trước mỗi migration hoặc release | Đến khi release kế tiếp ổn định | ❌ |
| Bản sao ngoài máy | Hằng tuần | 4 bản | ❌ |

Mục tiêu: mất tối đa dữ liệu của 24 giờ (RPO), khôi phục xong trong 1 giờ (RTO).

## 7. Rollback

### 7.1 Khi nào rollback

Rollback khi trong thời gian theo dõi có một trong các dấu hiệu: API `/health` lỗi liên tục quá 5 phút,
lỗi 5xx tăng rõ trong log edge hoặc API, một mục nghiệm thu N-01 đến N-05 không đạt và không sửa nhanh
được, hoặc lỗi phân quyền làm lộ dữ liệu. Lỗi phân quyền thì đóng lối vào ngay (`docker stop
webatlas-edge-1`), không chờ hết thời gian theo dõi.

### 7.2 Từng thành phần

| Thành phần | Cách rollback | Hạn chế |
|---|---|---|
| Bản build web | Dựng lại từ commit cũ: `git worktree add /tmp/wa-<SHA> <SHA>` rồi chạy `infra/public/build-web.sh` trong worktree đó | Không giữ bản build trước (R-14) |
| API công khai | Đưa mã về commit cũ rồi `systemctl --user restart webatlas-public-api` | API chạy từ working tree `~/webatlas`, nên đổi commit cũng đổi cấu hình edge, GeoNode và Compose đang được mount; nên chạy API từ một worktree release riêng |
| Cấu hình edge | `git revert` hoặc chép lại tệp cũ; `nginx -t`; `nginx -s reload` | Không gián đoạn |
| Cấu hình GeoServer (`wps.xml`, `rest.properties`, style) | Chép lại tệp cũ vào thư mục dữ liệu; `POST /rest/reload` | Không có sao lưu định kỳ của thư mục dữ liệu (§6) |
| Client Keycloak | Chạy lại `infra/public/keycloak-clients.sh` của commit cũ | |
| Migration CSDL | `npm run migrate:down` cho migration có `down` an toàn | Một số `down` làm mất dữ liệu (migration 25); chưa có bản sao lưu để khôi phục |

### 7.3 Điểm rollback cần có trước release

Trước khi chuyển runtime: SHA đang chạy (`cat ~/webatlas-data/public-web/current/.commit`,
`git rev-parse HEAD`), bản sao của mọi tệp cấu hình ngoài Git sẽ đổi (env, `wps.xml`, `rest.properties`,
drop-in systemd) trong `~/webatlas-data/rollback/<ngày>/`, và tên bản sao lưu tạo ngay trước migration.

### 7.4 Diễn tập rollback

Diễn tập lần đầu ngày 2026-12-07 trên production (§2.7): `release.sh rollback` 4 giây, `release.sh <commit>` 10 giây.

### 7.5 Điểm rollback hiện tại (2026-11-30)

| Thành phần | Đang chạy | Điểm rollback |
|---|---|---|
| Mã nguồn | `main` `82df707` | `007276b` (trước khi merge truy cập công khai); `a753c22` (merge) |
| Bản build web | `1fa08cb` (cùng mã web với `82df707`) | Dựng lại từ `2348348` |
| Cấu hình edge | `default.conf` trong Git | `~/webatlas-data/rollback/2026-11-30/default.conf.before-404` |
| GeoServer `wps.xml` | WPS tắt | `~/webatlas-data/rollback/2026-11-30/wps.xml.before` |
| Style `kiem_thu_s1_tram_do` | Không đổi | `~/webatlas-data/rollback/2026-11-30/geoserver-style-kiem_thu_s1_tram_do.sld` |
| Env API công khai, drop-in systemd | Như §2.5 | `~/webatlas-data/rollback/2026-11-30/main-before-merge/` |
| Dữ liệu | Thư mục dữ liệu PostgreSQL 1,4 GB, schema 41 migration | ❌ không có bản sao lưu |

Thư mục `~/webatlas-data/rollback/` có quyền 700 vì chứa bản sao file env.

## 8. Tổng hợp kết quả kiểm tra ngày 2026-11-30

| Kiểm tra | Môi trường | Kết quả |
|---|---|---|
| Test API | `npm run test:api` trên `main` `82df707` | 112 tệp; 1017 đạt, 1 bỏ qua |
| Test web | `vitest run` trên `1fa08cb` (mã web không đổi tới `82df707`) | 226 tệp; 1707/1707 |
| Biên dịch kiểu | `tsc --noEmit` web và API | 0 lỗi |
| Lint web | `oxlint` | 0 lỗi, 12 cảnh báo |
| Định tuyến edge | `curl` tới `192.168.88.15:4000` | Các trang 200; `/abcxyz` 404; `/healthz` 200; `/api/platform/services` 200; WMS 200; WMTS `image/png`; WPS, WCS, `POST /geoserver/wfs`, `/geoserver/rest/`, `/auth/admin/`, `/auth/realms/master/` 403; `POST /api/auth/login` 404; `/catalogue/` 404 |
| Log sau thay đổi | Edge 07:36–08:20; `public-api.log` sau khi khởi động lại | Edge: 0/427 request 5xx, 1 dòng `[error]` là request thử `POST /geoserver/wfs` bị chặn đúng; API: 216 dòng, 0 lỗi |
| GeoServer sau khi tắt WPS | `127.0.0.1:18081` | WPS "Service WPS is disabled" ở mọi địa chỉ, kể cả theo workspace; WMS, WFS, WCS, WMTS 200 |
| Đăng nhập SSO | `GET /api/auth/oidc/login` | 302 tới `https://webatlas.datasphere.id.vn/auth/realms/webatlas/…`, có PKCE |
| Keycloak | `/.well-known/openid-configuration` | Issuer `https://webatlas.datasphere.id.vn/auth/realms/webatlas` |
| GeoNode, người dùng không quản trị | `step7-nonadmin` qua SSH tunnel | Xem §4.4: S-21 không đạt; S-22 đạt; mọi thay đổi thử đã hoàn tác |
| Cổng | `ss -ltn` | `0.0.0.0:4000`; còn lại `127.0.0.1` |
| Truy cập công khai | `curl https://webatlas.datasphere.id.vn/healthz` lúc 08:18 | 404 rỗng từ Cloudflare, request không tới máy chủ |
| DNS GeoNode | `dig @javier.ns.cloudflare.com webatlas-catalogue.datasphere.id.vn` | NXDOMAIN |

Trong lúc kiểm tra, edge từng trả bản đồ cho mọi địa chỉ (`/abcxyz`): đây là lỗi của cấu hình
`try_files`, đã sửa ở `1fa08cb` và kèm test định tuyến trong web.

## 9. Xác nhận sẵn sàng

### 9.1 Kết luận

Kết luận dưới đây là của ngày 2026-11-30; thay đổi sau đó ở §2.7, trạng thái từng mục ở §3 đến §5.

Ở thời điểm 08:18 UTC ngày 2026-11-30:

- **WebATLAS (`webatlas.datasphere.id.vn`) sẵn sàng có điều kiện.** Lối vào đã chặn mọi đường dẫn quản
  trị, đăng nhập mật khẩu tắt, test tự động đạt, và mã nguồn đang chạy là `main` sạch. Điều kiện là các
  việc ở §9.2, trước hết là sao lưu: hiện không có bản sao lưu nào của dữ liệu đang phục vụ.
- **GeoNode (`webatlas-catalogue.datasphere.id.vn`) chưa sẵn sàng.** S-21 phải xử lý trước khi mở,
  cùng bước 5 của thiết kế truy cập công khai (địa chỉ công khai, cổng đăng nhập).

Trong 67 mục kiểm có mã ở §3 đến §5 (không tính 3 mục ➖; mục N tính theo cột "Công khai"), 37 mục
đạt (55%), 22 mục đạt một phần hoặc còn chờ (33%) và 8 mục chưa đạt (12%): R-09, R-14, S-13, S-14,
S-21, S-25, S-26, P-08. 10 trong 22 mục đạt một phần là nghiệm thu qua địa chỉ công khai (N-01 đến
N-10), chỉ chờ edge proxy định tuyến; ở lối vào 4000, 7 mục trong số đó đã đạt.

### 9.2 Việc còn lại trước khi mở WebATLAS cho người dùng ngoài

| Mã | Hạng mục | Người làm | Cách xử lý | Liên quan |
|---|---|---|---|---|
| C-1 | Không có sao lưu | Phụ trách release | Cài quy trình §6.3 bằng cron, diễn tập khôi phục một lần, chọn nơi lưu ngoài máy | R-09, §6 |
| C-2 | Edge proxy chưa định tuyến địa chỉ công khai | Quản trị viên tổ chức | Kiểm bằng `curl -I https://webatlas.datasphere.id.vn/healthz` từ ngoài mạng, phải trả `200 ok`; rồi nghiệm thu cột "Công khai" ở §3.5 | N-01 đến N-10 |
| C-3 | Cổng 4000 mở cho toàn LAN | Quản trị viên gửi IP edge; phụ trách release sửa `default.conf` | `allow <IP>; deny all;` và `set_real_ip_from <IP>` | S-02 |
| C-4 | ✅ Keycloak khoá khi đoán mật khẩu, có chính sách mật khẩu (07/12) | Phụ trách release | | S-13 |
| C-5 | Tài khoản dùng chung `demo`, `khach.demo` | Người dùng quyết định | Tắt `demo` trên production; đổi mật khẩu hoặc giới hạn `khach.demo`. Các tài khoản `demo.*` (07/12) là tài khoản trình diễn có chủ đích | S-16 |
| C-6 | Log không xoay vòng | Phụ trách release | `max-size`/`max-file` cho log Docker; `logrotate` cho `public-api.log` | S-25 |
| C-7 | Đĩa `/home` dùng 100% (còn 14 GB ngày 07/12); chưa dọn theo quyết định của người dùng | Người dùng quyết định | Dọn chỗ hoặc thêm đĩa; là điều kiện của sao lưu (C-1) | R-10 |
| C-8 | Keycloak chạy `start-dev` trên H2 | Người dùng quyết định thời điểm | Chuyển sang chế độ production trên PostgreSQL | S-14 |

### 9.3 Việc trước khi mở GeoNode

| Mã | Hạng mục | Cách xử lý | Liên quan |
|---|---|---|---|
| G-1 | Người dùng GeoNode thường quản trị được GeoServer qua REST | Siết `rest.properties` về `ROLE_ADMINISTRATOR` (giữ đọc `layers`, `styles`, `sldservice`, `about` cho trình sửa style), chặn `/geoserver/rest/` trên địa chỉ danh mục, đổi mật khẩu CSDL `geonode_data` vì đã có thể bị đọc | S-21, P-08 |
| G-2 | Bước 5 của thiết kế: `SITEURL`, `ALLOWED_HOSTS`, issuer công khai, cổng oauth2-proxy, tuyến `/catalogue/` ở edge | Theo thiết kế truy cập công khai | §2.3 |
| G-3 | DNS `webatlas-catalogue.datasphere.id.vn` | Quản trị viên tạo bản ghi | §8 |
| G-4 | ✅ Bật lại liên kết GeoNode trên trang chủ | `PLATFORM_GEONODE_URL=https://webatlas.datasphere.id.vn/catalogue` | §2.5 |
| G-5 | ✅ Xoá tài khoản thử `step7-nonadmin` (07/12) | | §2.7 |

### 9.4 Không chặn vận hành

S-14 (Keycloak sang chế độ production và PostgreSQL), S-17 (cookie `HttpOnly`), S-24 (tách môi trường
phát triển), R-14 và R-15 (giữ bản build trước, chạy API từ worktree release), S-26 (báo động), P-04 và
P-09 (rà soát tài khoản `admin`).
