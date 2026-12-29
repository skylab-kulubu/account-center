<div align="center">
  <a href="https://yildizskylab.com">
    <img src="https://raw.githubusercontent.com/skylab-kulubu/skylab-assets/main/logos/skylab/skylab-colored.svg" alt="SKY LAB Logosu" width="120" />
  </a>

  <h1>SKY LAB Hesap Merkezi</h1>

  <p>
    SKY LAB üyeleri için güvenli ve markalı<br />
    hesap, oturum ve kimlik bilgisi yönetimi.
  </p>

  <p>
    <a href="https://my.yildizskylab.com"><img src="https://img.shields.io/badge/Canlı-my.yildizskylab.com-003694?style=for-the-badge" alt="Canlı" /></a>
    <a href="https://github.com/skylab-kulubu/account-center/pkgs/container/account-center"><img src="https://img.shields.io/badge/GHCR-account--center-2088FF?style=for-the-badge&logo=docker&logoColor=white" alt="GHCR imajı" /></a>
  </p>

  <p>
    <a href="https://github.com/skylab-kulubu/account-center/actions/workflows/ci.yml"><img src="https://github.com/skylab-kulubu/account-center/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
    <img src="https://img.shields.io/badge/Next.js-16.4.6-000000?style=flat-square&logo=nextdotjs" alt="Next.js 16.4.6" />
    <img src="https://img.shields.io/badge/React-19.3.1-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19.3.1" />
    <img src="https://img.shields.io/badge/TypeScript-5.9.3-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.9.3" />
    <img src="https://img.shields.io/badge/Node.js-26-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 26" />
    <img src="https://img.shields.io/badge/PostgreSQL-18-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 18" />
    <img src="https://img.shields.io/badge/Keycloak-26.7.4-4D4D4D?style=flat-square&logo=keycloak" alt="Keycloak 26.7.4" />
  </p>
</div>

---

## Hızlı başlangıç

Hazır imaj GHCR'de herkese açıktır; giriş yapmadan çekilir:

```bash
docker pull ghcr.io/skylab-kulubu/account-center:production
```

Sürümler SemVer'dir; her yayın bir `vX.Y.Z` GitHub Release'idir ve değişiklik notu oradadır ([ADR 0103](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0103-products-are-versioned-with-semver-and-a-release-tags-the-image-built-once-on-main.md)). İmaj şimdilik yalnız linux/amd64.

| Etiket | Anlamı |
| --- | --- |
| `vX.Y.Z` | Bir yayın; değişmez (`main`'de test edilmiş imaja eklenir, yeniden derlenmez). İlk yayından sonra görünür. |
| `vX.Y`, `vX`, `latest` | O dizideki son yayın / son kararlı yayın. |
| `sha-<sha7>` | Tek bir commit'in imajı. |
| `production` | `my.yildizskylab.com`'da çalışan sürüm. `main`'de test edilmiş imajın aynısıdır, yeniden derlenmez. |
| `production-<sha7>` | Belirli bir `production` commit'inin imajı (sabitlemek için). |
| `main` | `main` dalının bütün testleri geçmiş son imajı; henüz yayınlanmamış işler içerebilir. |
| `main-<sha7>` | Belirli bir `main` commit'inin imajı. |

### Docker Compose ile

[`examples/docker-compose.yml`](examples/docker-compose.yml) PostgreSQL 18'i, migration'ları bir kez uygulayan `migrate` işini, uygulamayı ve önünde HTTPS sonlandıran Caddy'yi kurar. Uygulama `APP_URL` ve `OIDC_ISSUER` için HTTPS ister; Caddy `https://localhost:8443` için kendi yerel sertifikasını üretir.

```bash
cd examples
cp env.example .env   # değerleri doldur (aşağıdaki tablo)
docker compose up -d
```

Ardından `https://localhost:8443` açılır ve Keycloak'a yönlendirilirsin. Keycloak bu dosyada yoktur; aşağıdaki [Keycloak gereksinimleri](#keycloak-gereksinimleri) karşılanmalıdır.

Zorunlu değerler (`examples/.env`; gerçek değerler repoya girmez):

| Değişken | Anlamı | Örnek / üretim |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | Örnek PostgreSQL'in parolası; `DATABASE_URL` içine girdiği için yalnız harf ve rakam | `openssl rand -hex 24` |
| `SESSION_SECRET` | Oturum, CSRF ve referans HMAC anahtarı (base64, en az 32 bayt) | `openssl rand -base64 48` |
| `TOKEN_ENCRYPTION_KEY` | Token ve Sudo kanıtı şifreleme anahtarı (base64, tam 32 bayt) | `openssl rand -base64 32` |
| `OIDC_ISSUER` | Keycloak realm adresi, HTTPS | `https://e.yildizskylab.com/realms/e-skylab` |
| `OIDC_CLIENT_SECRET` | Keycloak'taki `account-center` istemcisinin sırrı (en az 32 karakter) | Keycloak'tan |
| `APP_URL` | Tarayıcıdaki adres; Caddyfile ve yönlendirme adresiyle aynı | `https://localhost:8443` (varsayılan) |
| `OIDC_UPSTREAM_SESSION_MAX_SECONDS` | Realm'in SSO Session Max değeri | `28800` (varsayılan, SKY LAB realm'i) |

Örnek kurulum `AUTH_TRUSTED_PROXY=none`, `ACCOUNT_ACCESS_GATE_MODE=off` ve `ACCOUNT_ERASURE_MODE=off` ile çalışır. Kulüp profili ve Bildirimler için `CORE_API_URL` ve `SKYNOTIFY_API_URL` isteğe bağlıdır; bütün değişkenler [Ortam değişkenleri](#ortam-değişkenleri) bölümündedir. Açılışta `scripts/validate-env.mjs` her değeri denetler: yer tutucu (`<...>`, `example`, `change-me`) ya da HTTPS olmayan adres süreci başlatmaz.

### Tek konteyner

PostgreSQL'in hazırsa (sürüm 17 ya da 18; CI ikisinde de migration'ları dener) önce migration, sonra uygulama:

```bash
docker run --rm --env-file account-center.env ghcr.io/skylab-kulubu/account-center:production node scripts/migrate.mjs
docker run -d --name account-center -p 3000:3000 --env-file account-center.env ghcr.io/skylab-kulubu/account-center:production
```

Önüne HTTPS sonlandıran bir proxy konur (`APP_URL` o adrestir). Süresi dolmuş kimlik materyalini temizleyen iş saatte bir aynı imajla koşar: `node scripts/prune-auth.mjs` ([saklama kılavuzu](docs/auth-retention-runbook.md)).

### Sağlık uçları

| Uç | Ne denetler |
| --- | --- |
| `GET /api/health` | Yalnız sürecin canlılığı: `{"status":"ok","service":"account-center"}` |
| `GET /api/ready` | Ortam yapılandırması, PostgreSQL tabloları ve migration kayıtları, `enforce` modunda erişim engeli Redis'i. Hazır değilse `503`. Deploy kapısıdır. |
| `GET /api/ready?gate=skip` | Erişim engeli Redis'i dışında aynı denetimler; imajın `HEALTHCHECK`'i bunu sorar ([Üretim işletimi](#üretim-işletimi)). |

### Keycloak gereksinimleri

Hesap Merkezi kimliği yalnız Keycloak'tan alır ve kişinin kendi değişikliklerini Keycloak'taki **sky-account SPI** ile yapar. Bu yüzden düz bir Keycloak yetmez; SPI'ları içeren SKY LAB Keycloak imajı gerekir: [`e-skylab-keycloak`](https://github.com/skylab-kulubu/e-skylab-keycloak) (`ghcr.io/skylab-kulubu/e-skylab-keycloak`, Keycloak 26.7.4). İstemciyi ve realm ayarlarını oradaki uzlaştırıcı `config/reconcile-account-center.sh` kurar; elle kuruluyorsa beklenen sözleşme şudur ([ayrıntı](docs/keycloak-26.7.4-contract.md)):

- **İstemci:** `account-center` adında confidential (gizli) istemci, istemci kimlik doğrulaması `client_secret_basic`. Yalnız Standard flow (Authorization Code) açık; implicit, Direct Access Grants ve service account kapalı. **S256 PKCE** ve **Pushed Authorization Requests** zorunlu. `fullScopeAllowed` kapalı, web origin yok.
- **Yönlendirme adresleri** (`APP_URL` = `https://my.yildizskylab.com` için; kendi kurulumunda kendi `APP_URL`'n):
  - Redirect URI, tam olarak: `https://my.yildizskylab.com/api/auth/callback`
  - Backchannel logout URL (oturum gerekli): `https://my.yildizskylab.com/api/auth/backchannel-logout`; front-channel logout kapalı
  - Post logout redirect URI: `https://my.yildizskylab.com/api/auth/logout/callback`
- **Token:** istek `scope` değeri tam olarak `openid`'dır; gerekenler istemcinin varsayılan kapsamından gelir. Access token'da `aud` tam olarak `["account","core"]` ya da `["account","core","skynotify"]`, `resource_access.account.roles` içinde `manage-account` ve `view-profile` bulunmalı, `resource_access.core` bulunmamalıdır. SKY LAB realm'inde bunu `account-center-account-api` istemci kapsamı sağlar.
- **Roller:** kişinin `account` istemcisinde `manage-account` ve `view-profile` rolleri (realm'in varsayılan rolü) olmalıdır. "YTÜ hesabını bağla" için ayrıca `account-center` istemcisinin `account.manage-account-links` scope mapping'i gerekir.
- **SPI:** `${OIDC_ISSUER}/sky-account/v1` erişilebilir olmalıdır.

Account Center service account ya da Keycloak Admin REST kullanmaz; her çağrı kişinin kendi token'ıyla yapılır. Bütün platformu (Keycloak, core, SkyNotify…) birlikte kurmak için: [e-skylab](https://github.com/skylab-kulubu/e-skylab).

Sayfa CSP'sindeki `form-action`, `OIDC_ISSUER`'ın origin'ini tanır (`src/config/keycloak-origin.ts`; tanımsızsa `https://e.yildizskylab.com`): çıkış, Sudo modunun Microsoft yedeği ve YTÜ bağlama gibi Keycloak'a form gönderimiyle giden akışlar kendi Keycloak adresinle de çalışır.

## Projenin amacı

Hesap Merkezi, bir SKY LAB üyesinin kendi hesabıyla ilgili her işi tek bir arayüzden yapmasını sağlar: ad ve kullanıcı adı, okul ve kişisel e-posta, parola, geçiş anahtarları (passkey), doğrulama uygulaması, açık oturumlar, kulüp profili, iletişim tercihleri, bildirim kutusu, yetkilerin görünümü ve hesap silme. `my.yildizskylab.com` üzerinde bağımsız bir ürün olarak çalışır; yönetim panelinin (`admin.yildizskylab.com`) ya da Keycloak giriş temasının içine gömülmez ([ADR 0041](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0041-account-center-is-my-yildizskylab.md), [ADR 0043](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0043-account-center-owns-every-self-service-action-keycloak-extended-by-spi.md)).

Keycloak kimliğin tek kaynağıdır. Bu uygulama ikinci bir kullanıcı dizini oluşturmaz; tarayıcıya Keycloak erişim ya da yenileme token'ı vermez. Hassas işlemler sunucu tarafındaki BFF üzerinden yürütülür; kimlik ve kimlik bilgisi değişiklikleri Keycloak'a eklenen `sky-account` uzantısıyla (SPI) yapılır ve her biri `my.` içinde alınan bir Sudo modu kanıtı ister.

## Platformdaki yeri

Hesap Merkezi SKY LAB platformunun bir parçasıdır; ürünlerin haritası, ortak sözlük ve mimari kararlar [e-skylab](https://github.com/skylab-kulubu/e-skylab) deposundadır ([mimari](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/architecture.md), [depo kataloğu](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/repositories.md)).

```mermaid
flowchart LR
  B[Tarayıcı / SkyApp WebView] -->|opak __Host- çerezi| AC[account-center BFF<br/>my.yildizskylab.com]
  AC -->|OIDC: PAR + PKCE, yenileme, çıkış| KC[Keycloak<br/>e.yildizskylab.com]
  AC -->|Account REST: salt okuma, oturum silme| KC
  AC -->|sky-account SPI: kimlik ve kimlik bilgisi| KC
  KC -->|backchannel logout| AC
  AC -->|kişinin token'ı, /v1| CORE[core-backend<br/>api.yildizskylab.com]
  AC -->|kişinin token'ı, /v1/me| SN[SkyNotify]
  AC --> PG[(PostgreSQL)]
  AC -->|MGET, salt okuma| RD[(Erişim engeli Redis'i)]
```

| Kiminle | Ne için |
| --- | --- |
| [e-skylab-keycloak](https://github.com/skylab-kulubu/e-skylab-keycloak) | Giriş (OIDC), Account REST okumaları, sky-account SPI ([sözleşme](https://github.com/skylab-kulubu/e-skylab-keycloak/blob/main/docs/sky-account-api.md)), Web handoff ile SkyApp'ten oturum açık gelme ([web-handoff.md](docs/web-handoff.md)) |
| [core-backend](https://github.com/skylab-kulubu/core-backend) | Kulüp profili, profil fotoğrafı, öğrenci kartı, SkyPass Google Cüzdan, iletişim tercihleri, tanıtım izni ve ekip sayfası tercihi, uygulama ayarları, hesap silme |
| [skynotify-backend](https://github.com/skylab-kulubu/skynotify-backend) | Kişinin uygulama içi bildirim kutusu ve ulaşmayan e-posta uyarıları |
| [skylcn-ui](https://github.com/skylab-kulubu/skylcn-ui) | Ortak tasarım bileşenleri ve tema |

## Teknoloji

| Alan | Seçim | Sürüm (repodan) |
| --- | --- | --- |
| Çalışma ortamı | Node.js, `node:26-alpine` (digest sabit) | 26 (`.nvmrc`, `engines >=26`) |
| Paket yöneticisi | pnpm (Corepack 0.37.0; Node 25+ Corepack içermez) | 12.3.4 |
| Çatı | Next.js App Router, `output: "standalone"`, webpack derlemesi | 16.4.6 |
| Arayüz | React, Tailwind CSS, lucide-react | 19.3.1, 4.3.3, 1.55.0 |
| Tasarım sistemi | `@skylab-kulubu/skylcn-ui` (npm) | ^0.3.0 |
| Dil | TypeScript (strict) | 5.9.3 |
| OIDC ve JWT | oauth4webapi, jose | 3.8.8, 6.2.12 |
| Veritabanı | PostgreSQL, `pg` sürücüsü | PostgreSQL 18 (17 ile uyumluluk testi), `pg` 8.16.3 |
| Erişim engeli | Redis, ioredis | Redis 7.4 (CI), ioredis 5.9.2 |
| Kimlik | Keycloak + sky-account SPI | 26.7.4 |
| Test | Vitest + Testing Library, Playwright + axe-core | Vitest 5.0.1, Playwright 1.63.0 |
| Lint | ESLint, `eslint-config-next` | 9.39.2 |

`skylcn-ui` kulübün ortak bileşen kütüphanesidir; bileşen ve görünüm kararları kendi deposunda verilir, burada yalnız kullanılır. Dependabot yalnız `@skylab-kulubu/*` paketleri için haftalık PR açar.

## Özellikler

Menü altı bölümdür (Ana sayfa, Kişisel bilgiler, Parola ve güvenlik, Veri ve gizlilik, Bildirimler, Uygulamalar); alt sayfalar eski adreslerinde kalır. Geniş ekranda bölümler soldaki menüdedir. Telefonda (768 px ve daha dar; SkyApp WebView'i dahil) Meta Hesap Merkezi'nin düzeni kullanılır: menü yoktur, Ana sayfa "Hesap Merkezi" başlığı, kişi kartı ve bölümleri tek grupta listeleyen "Hesap ayarları" ile açılır; her sayfa tam genişlikte, sol üstte geri okuyla açılır ve içeri girerken sağdan, geri dönerken soldan kayar (hareketi azalt tercihinde kaymaz).

- **Ana sayfa** (`/`): hesabın özeti, profil fotoğrafı (yüklenemezse baş harfler) ve Birincil e-posta önerisi. Telefonda bölüm listesi; Parola ve güvenlik satırında açık güvenlik önerisi, Bildirimler satırında görülmemiş bildirim sayısı yazar.
- **Ekip davetleri** (`/davetler`): kişiyi bekleyen ekip davetleri, "Katıl" ve "Reddet". Menüde yoktur; davet beklerken Ana sayfada bildirim çıkar. Postadaki "reddet" bağlantısı girişsiz `/davet/reddet` sayfasını açar, davet düğmeye basınca reddedilir. Core'da davetler kapalıyken `/davetler` ve bildirim yoktur ([mimari](docs/architecture.md#ekip-davetleri)).
- **Kimlik** (`/identity`, Kişisel bilgiler altında): ad ve soyad (doğrulanmış YTÜ hesabında YTÜ kaydından gelir ve kilitlidir; diğer hesaplarda değişiklik SPI'ye yazılır ve core'daki kulüp profili adı hemen ardından eşitlenir, eşitleme başarısız olursa uyarı çıkar), kullanıcı adı değişikliği (benzersizlik ve 14 günlük bekleme SPI'de; sonuçları anlatan onay penceresi ve Sudo modu), YTÜ durumu ve okul / birincil e-posta satırları. Doğrulanmamış hesap "YTÜ hesabını bağla" ile (onay penceresi, Sudo modu, Keycloak `kc_action=idp_link`) Microsoft girişine gider; dönüşte bağlantı kimlik yeniden okunarak doğrulanır. Bağlantıyı kaldırma yoktur. `/personal-information` kalıcı olarak `/identity` adresine yönlenir.
- **E-posta ve giriş** (`/email`): okul e-postası (salt okunur), varsa kulüp e-postası (salt okunur; SkyMail atar), kişisel e-postayı adrese gönderilen altı haneli kodla ekleme, değiştirme ve kaldırma (Sudo modu; kod aynı sayfadaki diyalogda girilir, sayfa yenilense de bekleyen kod geri gelir; kulüp alan adındaki adres reddedilir) ve birincil adres seçimi (Sudo modu). SKY LAB postaları birincil adrese gider; SkyNotify bir adrese posta ulaşmadığını bildirirse sayfa uyarır. Parolayla girişte kullanıcı adı, birincil e-posta, YTÜ'ye bağlı hesabın okul e-postası ve kodla doğrulanmış kişisel e-posta kullanılabilir; doğrulanmamış bir adres yanlış parolayla aynı cevabı alır.
- **İletişim tercihleri** (`/communication-preferences`, Veri ve gizlilik altında): duyuru ve haber postaları için ana anahtar, kulüp geneli ve ekip ekip (alt ekipler girintili, "üst ekipten" gelen değer işaretli) Duyurular / Haberler anahtarları, takip edilen ekipler ve herkese açık bir ekibi takip etme; kişinin ekiplerinin görev e-postaları (Ekip çalışması); ayrıca tanıtım izni anahtarı. Postadaki bağlantıyla gelen kişide ilgili satır vurgulanır. Veriler core `/v1/users/me/communication-preferences` ve `/v1/users/me/consents` uçlarından okunur ve yazılır; core'da özellik kapalıyken sayfa "şu an kullanılamıyor" der. Hesap postaları (giriş kodu, bilet, sertifika) bu ayarlardan etkilenmez ([mimari](docs/architecture.md#i̇letişim-tercihleri)).
- **Parola ve güvenlik** (`/security`): parola değiştirme ya da belirleme (realm parola politikası geri bildirimiyle, isteğe bağlı olarak diğer cihazlardaki oturumları kapatarak), doğrulama uygulaması (TOTP) kurulumu (QR kodu tarayıcıda çizilir), passkey ekleme (WebAuthn `my.` üzerinde çalışır) ve kimlik bilgisi kaldırma. Her adım Sudo modundan geçer ve Keycloak'a yönlendirme gerektirmez.
- **Sudo modu**: hassas işlemlerden önce parola, passkey ya da doğrulama uygulaması koduyla beş dakikalık yeniden doğrulama. Bunların hiçbiri olmayan kişiye Birincil e-postasına altı haneli kod gönderilir; YTÜ'ye bağlı hesap ayrıca Microsoft ile yeniden girebilir. Kanıt sunucuda şifreli saklanır.
- **Bildirimler** (`/notifications`): kişinin uygulama içi kutusu (SkyNotify `GET /v1/me/inbox`): yeniden eskiye, okunmamışlar işaretli, tek tek okundu/okunmadı ve arşiv, "Hepsini okundu yap", eski sayfalar imleçle. Sayfa açılınca hepsi görüldü olur ve kenar çubuğundaki görülmemiş sayısı (`counts.unseen`) sıfırlanır. Bağlantı yalnız `yildizskylab.com` ya da alt alan adındaki `https` adresiyse açılır; sky-app'in uygulama içi yolları (`/events/…`) web'de, bağlantısı olmayan bildirim (`link: null`) her yerde bağlantısız görünür. Okunamayan tek bildirim atlanır, ötekiler ve eski sayfalar çalışır; atlananların yalnız sayısı loglanır (`inbox_items_skipped`). Bildirimler 90 gün tutulur. SkyNotify token'ı tarayıcıya inmez; `SKYNOTIFY_API_URL` tanımsızsa sayfa kapalı olduğunu söyler.
- **Kulüp profili** (`/club-profile`): SKY numarası, okul e-postası ve telefon salt okunur; bağlı öğrenci kartı satırından açılan ayrıntıdaki "Kartı kaldır" ile kaldırılır (çip numarası core'da silinir); üniversite, fakülte, bölüm ve LinkedIn bağlantısı düzenlenebilir (YTÜ'ye bağlı kişide ilk üçü YTÜ hesabından gelir ve salt okunurdur); profil fotoğrafı önizlemeyle yüklenir, değiştirilir ya da kaldırılır; ekip sayfalarında görünme tercihi buradadır. Veriler core `/v1/users/me` uçlarından aynı kullanıcı token'ıyla okunur ve yazılır; `CORE_API_URL` tanımsızsa sayfa kapalı olduğunu söyler. Core Google Cüzdan'ı açtıysa (`GET /v1/skypass/wallet`) aynı sayfada SkyPass'i Google'ın "Google Cüzdana ekle" düğmesi ve "Cüzdandan kaldır" çıkar ([mimari](docs/architecture.md#skypass-google-cüzdan)); Apple Cüzdan'ı açtıysa iPhone ve Mac'te "Apple Cüzdan'a ekle" de çıkar ([mimari](docs/architecture.md#skypass-apple-cüzdan)).
- **Yıllık kulüp üyeliği**: Kulüp profilindeki "Üyelik" grubunun son satırı bu yılın durumunu yazar ("Üyesin, son gün 31.08.2027" ya da "Üye değilsin"); açılınca ödeme günü, tutar, geçmiş yıllar ya da nasıl ödeneceği görünür. Ana sayfanın Kulüp profili listesinde de durum vardır. Ekipte olup bu yılın ücreti işlenmemiş kişiye her sayfanın üstünde kapatılamayan bir satır çıkar; ödeme işlenince sonraki sayfada ya da sekme yeniden öne gelince kalkar. Veri core `GET /v1/users/me/membership`'ten okunur; core'da özellik kapalıysa, yıl ayarlı değilse ya da core yanıt vermezse satır da uyarı da yoktur ([mimari](docs/architecture.md#yıllık-kulüp-üyeliği)).
- **Cihazlar** (`/sessions`, Parola ve güvenlik altında): açık oturumlar cihaz başına bir satır; satır ayrıntıyı ve "Bu cihazdan çıkış yap"ı açar, en altta "Diğer cihazlardan çıkış yap".
- **Uygulama başlatıcı** (üst çubuk ve `/apps`): sol üstteki "SKY LAB | Hesap" kişinin açabildiği öteki SKY LAB uygulamalarını (Yönetim, Forms, Notify, Mail) açan menüdür; Uygulamalar sayfasında aynı liste "Uygulamaları aç" grubunda. Liste core `GET /v1/users/me/shell`'den kişinin token'ıyla sunucu tarafında okunur (kişi başına 60 sn önbellek, 2 sn zaman aşımı). Core yanıt vermezse, `CORE_API_URL` tanımsızsa ya da Hesap merkezi tek kalırsa işaret bugünkü gibi ana sayfa bağlantısıdır ve grup görünmez. SkyApp WebView'inde üst çubuk ve grup yoktur, çağrı yapılmaz.
- **Yetkiler** (`/permissions`, Uygulamalar altında): takımlar, liderlik ve yetki seviyesi (Yönetim, Yönetim Kurulu, Denetim Kurulu) ile uygulama yetkilerinin salt okunur, Türkçe görünümü; ham rol kodları ve grup yolları yalnız katlanmış "Teknik ayrıntılar" bölümündedir, realm rolleri hiç gösterilmez. Core'da ekibe katılma talepleri açıkken kişi buradan bir ekibe katılmayı talep eder ve taleplerini görür ([mimari](docs/architecture.md#ekibe-katılma-talepleri)).
- **Uygulama ayarları** (`/app-preferences`, Uygulamalar altında): uygulamaların core'da kişi başına tuttuğu küçük görünüm ayarlarının özeti (hangi uygulama, kaç anahtar, son değişiklik) ve uygulama başına sıfırlama; değerler görünmez (core `/v1/users/me/app-preferences`, [ADR 0081](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0081-each-app-keeps-its-user-preferences-in-core-under-its-own-namespace.md)).
- **Hesap silme** (`/delete-account`, Veri ve gizlilik altında): dayanıklı, yeniden denenebilir silme/anonimleştirme isteği (niyet onayı, Sudo modu, birebir `HESABIMI SİL` metni); silmeyi core yönetir ([ADR 0051](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0051-core-orchestrates-cross-service-erasure.md)). Production'da açıktır (`ACCOUNT_ERASURE_MODE=enforce`); `off` olan kurulumda sayfa kapalı olduğunu söyler.
- **SkyApp WebView'ı**: SkyApp'ten Keycloak'ın Web handoff'uyla oturum açık gelen kişide uygulamanın kendi üst çubuğuna yer bırakan görünüm; oturum ömrü Keycloak oturumunun gerçek bitişine göre sayılır ([web-handoff.md](docs/web-handoff.md), [ADR 0048](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0048-skyapp-to-web-handoff-lives-in-keycloak.md)).
- SKY LAB tasarım dili, erişilebilir klavye kullanımı ve mobil uyumlu arayüz: sayfalar `skylcn-ui` bileşenlerinden kurulur ([iç sayfa kuralları](docs/architecture.md#iç-sayfaların-düzeni)).

## Mimari

```text
account-center/
├── src/
│   ├── app/
│   │   ├── (account)/        hesap sayfaları (/, /identity, /email, /security, /sessions, ...)
│   │   ├── api/auth/         OIDC giriş, callback, çıkış, backchannel logout, oturum yenileme
│   │   ├── api/account/      tarayıcının çağırdığı BFF uçları
│   │   ├── api/health/       canlılık
│   │   ├── api/ready/        hazırlık (deploy kapısı)
│   │   ├── .well-known/      assetlinks.json, apple-app-site-association
│   │   ├── login/            oturum düşünce gösterilen giriş sayfası
│   │   └── account-deletion/ hesap silme durumu (oturumsuz, makbuz çereziyle)
│   ├── components/           React bileşenleri (skylcn-ui üzerine)
│   ├── config/               rotalar, yetki kataloğu, kulüp profili ve silme ayarları
│   ├── lib/                  tarayıcı ve sunucunun ortak kullandığı saf yardımcılar
│   ├── server/               yalnız sunucu (`server-only`)
│   │   ├── auth/             BFF: OIDC, opak oturum, CSRF, Sudo modu, hız sınırı, loglama
│   │   ├── access-gate/      platform çapındaki hesap erişim engeli (Redis)
│   │   ├── keycloak-account/ Account REST adaptörü ve access token sözleşmesi
│   │   ├── sky-account/      sky-account SPI istemcisi
│   │   ├── core/, skynotify/ core ve SkyNotify istemcileri
│   │   └── identity/, email/, security/, club-profile/, ...  sayfa ve uç başına servisler
│   └── proxy.ts              istek başına nonce'lu CSP, /internal → 404
├── migrations/               0001–0010 SQL migration'ları
├── maintenance/              prune-auth.sql (saatlik temizlik)
├── scripts/                  start, validate-env, migrate, prune-auth, e2e sunucuları ve kenar yolu denetimleri
├── tests/                    e2e (Playwright) ve fixtures (Keycloak 26.7.4, sky-account v1, core)
├── examples/                 hızlı başlangıç: docker-compose.yml, Caddyfile, env.example
├── docs/                     ayrıntılı belgeler
└── Dockerfile                çok aşamalı, standalone çıktı, `nextjs` kullanıcısı
```

Bağımlılık yönü: `src/app` → `src/server` ve `src/components` → `src/lib`, `src/config`. `src/server` altındaki her modül `server-only` ile işaretlidir; istemci paketine giremez. Tarayıcı veri çağrılarını yalnız `my.`'nin kendi `/api/*` uçlarına yapar; Keycloak, core ve SkyNotify'a giden her çağrı sunucudan çıkar.

| Katman | Sorumluluk |
| --- | --- |
| Next.js App Router | Sayfalar, sunucu bileşenleri ve HTTP uçları |
| BFF | OIDC (PAR + PKCE), token saklama, CSRF, Sudo modu ve oturum işlemleri |
| Keycloak | Kullanıcı, credential, grup ve giriş oturumlarının kaynağı; Account REST ile salt okuma |
| sky-account SPI | Keycloak içindeki kimlik / kimlik bilgisi değişiklikleri ve Sudo token'ı (`${OIDC_ISSUER}/sky-account/v1`) |
| PostgreSQL | Şifreli token setleri, opak oturumlar ve tek kullanımlık işlemler |
| Redis | Platform çapındaki hesap erişim engeli için salt okunur güven sınırı |
| Core API | Kulüp profili (`/v1/users/me`), uygulama başlatıcı (`/v1/users/me/shell`), yıllık üyelik (`/v1/users/me/membership`), öğrenci kartı (`/v1/skypass/card-bind`), SkyPass Google ve Apple Cüzdan (`/v1/skypass/wallet…`), iletişim tercihleri, tanıtım izni ve ekip sayfası tercihi (`/v1/users/me/consents`), uygulama ayarları ve silme/anonimleştirme iş akışının koordinasyonu |
| SkyNotify API | Bildirim kutusu (`/v1/me/inbox…`), telefon bildirimi alan cihazlar (`/v1/me/devices`) ve ulaşmayan e-posta bilgisi (`/v1/me/email-delivery`) |

Bu yapı [ADR 0058](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0058-admin-panel-keeps-tokens-on-its-server.md)'in BFF kalıbıdır (yönetim paneli de `my.`'nin bu desenini izler): tarayıcıda yalnız `Secure`, `HttpOnly`, `SameSite` ve `__Host-` kurallarına uyan opak çerezler bulunur; Keycloak token setleri PostgreSQL'de AES-256-GCM ile şifrelenir. Ayrıntı: [mimari belgesi](docs/architecture.md).

## Ana kavramlar

Terimler [e-skylab `CONTEXT.md`](https://github.com/skylab-kulubu/e-skylab/blob/main/CONTEXT.md) sözlüğündendir:

| Terim | Bu depoda |
| --- | --- |
| Account center | Bu ürün: kişinin kendi hesabını yönettiği `my.yildizskylab.com` |
| Sudo mode | Hassas işlemden önce `my.` içinde beş dakikalık yeniden doğrulama |
| sky-account SPI | Account center'ın bütün kimlik değişikliklerini yaptığı Keycloak uzantısı |
| Sign-in session | Keycloak SSO oturumu ve onun üzerindeki uygulama oturumu ("giriş oturumu") |
| Verified YTÜ account | YTÜ Microsoft bağlantısı olan hesap; adı ve okul e-postası kilitli |
| School / Personal / Primary e-mail | Okul, kodla kanıtlanmış kişisel ve postaların gittiği birincil adres |
| Club e-mail | SkyMail'in atadığı kulüp adresi; burada salt okunur, birincil olamaz |
| Permissions view | Ekip, liderlik, yetki seviyesi ve uygulama yetkilerinin salt okunur görünümü |
| Promotional consent | Kişi başına tek tanıtım izni (iletişim tercihlerinde) |
| Account erasure | Core'un yönettiği hesap silme/anonimleştirme |
| Web handoff | SkyApp'in WebView'da `my.`'yi oturum açık açması (Keycloak `sky-handoff`) |

Mimari kararlar: [e-skylab/docs/adr](https://github.com/skylab-kulubu/e-skylab/tree/main/docs/adr), özellikle 0041 (Hesap Merkezi `my.`'dedir), 0043 (bütün self-servis işler burada, Keycloak SPI ile genişler), 0044 (iki e-posta, birincil seçilir), 0048 (Web handoff Keycloak'tadır), 0051 (silmeyi core yönetir), 0058 (token'lar sunucuda kalır).

## API

Hesap Merkezi'nin başka servislerin çağırdığı bir `/v1` API'si yoktur ve servis hesabı token'ı kabul etmez; uçları yalnız kendi tarayıcı arayüzü içindir. OpenAPI dosyası yoktur. Platformun ortak API belge sayfası (Scalar, `api.yildizskylab.com` kökünde) hazırlanıyor; bu depo oraya uç eklemez.

| Yol | Ne için |
| --- | --- |
| `/api/auth/login`, `/api/auth/callback` | OIDC girişi (PAR + PKCE) ve dönüş |
| `/api/auth/logout`, `/api/auth/session/end` | Çıkış ve oturum sonu |
| `/api/auth/session/refresh` | Opak oturumun doğrulanması ve döndürülmesi |
| `/api/auth/backchannel-logout` | Keycloak'ın backchannel logout'u (OIDC form POST) |
| `/api/account/identity…`, `/api/account/email…` | Ad, kullanıcı adı, YTÜ bağlama, e-postalar |
| `/api/account/security…`, `/api/account/sudo…` | Parola, TOTP, passkey, kimlik bilgisi kaldırma; Sudo modu |
| `/api/account/sessions…` | Oturum listesi ve kapatma |
| `/api/account/club-profile…`, `/api/account/skypass/wallet/google`, `/api/account/skypass/wallet/apple` | Kulüp profili, fotoğraf, öğrenci kartı, Google ve Apple Cüzdan |
| `/api/account/communication-preferences`, `/api/account/promotional-consent`, `/api/account/team-page-consent` | Posta tercihleri ve izinler |
| `/api/account/app-preferences/{app}` | Uygulama ayarlarını sıfırlama |
| `/api/account/inbox…` | Bildirim kutusu |
| `/api/account/invitations…`, `/api/invitations/decline` | Ekip davetleri; ikincisi postadaki anahtarla, oturumsuz |
| `/api/account/access-requests…` | Ekibe katılma talepleri |
| `/api/account/deletion…` | Hesap silme |
| `/api/health`, `/api/ready` | Sağlık uçları |
| `/.well-known/assetlinks.json`, `/.well-known/apple-app-site-association` | Mobil passkey ilişkilendirmesi (değişkenler tanımsızsa `404`) |

Yazma uçları exact `Origin` ve oturuma bağlı CSRF kanıtı (`x-csrf-token`) ister; Sudo gerektiren uç kanıt yoksa `428 sudo_required` döner. Uç ayrıntıları: [mimari, sayfalar ve uçlar](docs/architecture.md#sayfalar-ve-uçlar) ve [hesap işlemleri](docs/account-actions.md).

Hesap Merkezi'nin çağırdığı uçlar (hepsi kişinin kendi access token'ıyla):

| Hedef | Taban | Sözleşme |
| --- | --- | --- |
| Keycloak OIDC | `OIDC_ISSUER` | [Keycloak sözleşmesi](docs/keycloak-26.7.4-contract.md) |
| Keycloak Account REST | `${OIDC_ISSUER}/account/` (yalnız `GET` ve `DELETE`) | [Keycloak sözleşmesi](docs/keycloak-26.7.4-contract.md#account-rest-salt-okuma) |
| sky-account SPI | `${OIDC_ISSUER}/sky-account/v1` | Kaynak: [e-skylab-keycloak `docs/sky-account-api.md`](https://github.com/skylab-kulubu/e-skylab-keycloak/blob/main/docs/sky-account-api.md); bu depodaki kopya: [docs/sky-account-api.md](docs/sky-account-api.md) |
| core | `CORE_API_URL` + `/v1/users/me…`, `/v1/access-requests/targets`, `/v1/invitations/decline` (token'sız), `/v1/skypass/…`, `/v1/account-deletion-requests…` | core-backend belgeleri |
| SkyNotify | `SKYNOTIFY_API_URL` + `/v1/me/inbox…`, `/v1/me/devices`, `/v1/me/email-delivery` | skynotify-backend belgeleri |

## Olaylar

Hesap Merkezi RabbitMQ'ya bağlanmaz; olay yayımlamaz ve tüketmez. Kişinin yaptığı kimlik değişikliklerinin olayları Keycloak'tan çıkar ([e-skylab-keycloak `docs/keycloak-events-to-rabbitmq.md`](https://github.com/skylab-kulubu/e-skylab-keycloak/blob/main/docs/keycloak-events-to-rabbitmq.md)).

## Yerel geliştirme

Gereksinimler: Node.js 26, pnpm 12.3.4 (`npm install -g corepack@0.37.0 && corepack enable`), PostgreSQL 17 ya da 18; erişim engelini denemek için Redis 7.4.

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

`pnpm db:migrate` ve `pnpm dev` ortam değişkeni ister ([aşağıda](#ortam-değişkenleri)); gerçek bir giriş akışı erişilebilir bir Keycloak gerektirir. Tarayıcı testleri oturumu veritabanına kendileri tohumlar, kimlik doğrulamayı atlayan özel bir yol yoktur. Bu Next.js sürümünün API'leri eski sürümlerden farklıdır; kod yazmadan önce [`AGENTS.md`](AGENTS.md)'ye bak.

### Ortam değişkenleri

Güvenli örnek değerler [`.env.example`](.env.example) dosyasındadır; gerçek gizli bilgiler repoya eklenmez. Konteyner girişi `node scripts/start.mjs`'tir (üretim imajında pnpm yoktur); açılışta bütün değişkenleri doğrular (`scripts/validate-env.mjs`) ve geçersiz ya da yer tutucu içeren bir değer süreci başlatmaz.

| Değişken | Zorunlu | Anlamı |
| --- | --- | --- |
| `APP_URL` | evet | Canonical, credential'sız HTTPS origin (`https://my.yildizskylab.com`). |
| `DATABASE_URL` | evet | Kimlik bilgili PostgreSQL URL'si. |
| `DATABASE_MIGRATIONS_URL` | hayır | Yalnız göç işi (`node scripts/migrate.mjs`) okur: şemanın sahibi rolün kimlik bilgili PostgreSQL URL'si. Uygulamanın ortamına girmez; yoksa göç işi `DATABASE_URL`'i kullanır. |
| `DATABASE_POOL_MAX` | hayır | Görev başına PostgreSQL bağlantı havuzu, 1-100, varsayılan 10. Her kopya (ve start-first deploy sırasında kısa süre ikinci görev) bu kadarını rolün bağlantı sınırından alır; kopya sayısıyla birlikte ayarlanır. |
| `SESSION_SECRET` | evet | base64/base64url, en az 32 bayt; CSRF, referans, hız sınırı ve oturum ardılı türetme HMAC anahtarı. Değiştirilince oturumlar düşmez; eski anahtarla döndürülmüş bir oturumda önceki tutamakla gelen ilk yeniden döndürme aynı ardılı veremez ve bir kez yeni ardıl üretir, sonraki döndürmeden itibaren aynı-ardıl davranışı geri gelir. |
| `TOKEN_ENCRYPTION_KEY` | evet | base64/base64url, tam 32 bayt; token, Sudo ve transaction şifreleme anahtarı (AES-256-GCM). |
| `OIDC_ISSUER` | evet | Canonical `https://<host>/realms/<realm>`; erişim engeli `enforce` iken tam olarak `https://e.yildizskylab.com/realms/e-skylab`. Origin'i CSP `form-action`'a da girer. |
| `OIDC_CLIENT_ID` | evet | Tam olarak `account-center`. |
| `OIDC_CLIENT_SECRET` | evet | Confidential client sırrı, en az 32 karakter. |
| `OIDC_UPSTREAM_SESSION_MAX_SECONDS` | evet | Doğrulanmış Keycloak SSO Session Max değeri (60 sn – 30 gün); `sky_session_expires` yokken oturum bitişinin tahmini. |
| `AUTH_TRUSTED_PROXY` | evet | `traefik`, `cloudflare` ya da `none`: istemci adresi hangi kenardan okunur ([kenar güveni](docs/auth-edge-trust.md)). |
| `AUTH_TRUSTED_PROXY_RANGES` | hayır | `traefik` modunda atlanacak proxy hop CIDR blokları; tanımsızsa özel ağ aralıkları. |
| `ACCOUNT_ACCESS_GATE_MODE` | evet | `enforce` ya da `off`. `enforce` iken aşağıdaki `ACCOUNT_ACCESS_REDIS_*` on bir değişkenin tamamı zorunludur (`HOST`, `PORT`, `USERNAME`, `PASSWORD`, `DATABASE`, `TLS` (`true` olmak zorunda), `TLS_SERVER_NAME`, `CA_CERT_FILE`, `TLS_CERT_FILE`, `TLS_KEY_FILE` ve `OPERATION_TIMEOUT_MS` (50-1000)); sertifika ve anahtar okunabilir PEM dosyalarıdır. |
| `ACCOUNT_ERASURE_MODE` | hayır | `off` (varsayılan) ya da `enforce`; `enforce` erişim engeli `enforce` ve `CORE_API_URL` ister ([hesap silme](docs/account-deletion.md)). |
| `CORE_API_URL` | hayır | Core'un canonical HTTPS origin'i. Tanımsızsa kulüp profili özellikleri kapalı kalır. |
| `SKYNOTIFY_API_URL` | hayır | SkyNotify API'sinin HTTPS adresi, yoluyla ve sonda `/` olmadan (production'da `https://api.yildizskylab.com/api/skynotify`). **Bildirimler** (`/notifications`) kişinin kutusunu buradan aynı kullanıcı token'ıyla okur (`aud ∋ skynotify`, bunu e-skylab-keycloak verir). Tanımsızsa sayfa kapalı olduğunu söyler, kenar çubuğunda sayı görünmez. E-posta sayfası ve özet, kişinin hangi adresine posta ulaşmadığını da buradan okur (`GET /v1/me/email-delivery`); tanımsızsa uyarı görünmez. |
| `PROFILE_PICTURE_ORIGIN` | hayır | Core'un profil fotoğraflarını yayımladığı origin; CSP `img-src` yalnız bunu ek olarak tanır (varsayılan `https://cdn.yildizskylab.com`). |
| `YTU_IDP_ALIAS` | hayır | YTÜ Microsoft identity provider'ının Keycloak alias'ı (1-64 karakter `[A-Za-z0-9_-]`; varsayılan `OBS`). "YTÜ hesabını bağla" yalnız bu alias için `kc_action=idp_link` ister; Keycloak tarafında `account-center` istemcisinin `account.manage-account-links` scope mapping'ine, kişinin de `account.manage-account` ya da `account.manage-account-links` rolüne ihtiyaç vardır (ikisini de Keycloak deposundaki uzlaştırıcı kurar). |
| `ANDROID_ASSET_LINKS_PACKAGE_NAME`, `ANDROID_ASSET_LINKS_SHA256_CERT_FINGERPRINTS` | hayır | İkisi birlikte ya hiç: `/.well-known/assetlinks.json`'u üretir; tanımsızsa `404`. |
| `APPLE_APP_SITE_ASSOCIATION_TEAM_ID`, `APPLE_APP_SITE_ASSOCIATION_BUNDLE_ID` | hayır | İkisi birlikte ya hiç: `/.well-known/apple-app-site-association`'ı üretir; tanımsızsa `404`. Biçimler [kenar güveni belgesinde](docs/auth-edge-trust.md#public-yol-sınırı-internal-ve-well-known). |
| `PORT`, `HOSTNAME` | hayır | Sunucu bağlama adresi (konteynerde `3000` ve `0.0.0.0`). |
| `OTEL_SERVICE_NAME` | hayır | Log satırlarındaki `service` ve izlerdeki `service.name` (imajda `account-center`). |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | hayır | OTLP/HTTP toplayıcısı (ör. `http://otel-collector:4318`). **Tanımsız ya da boşsa iz dışa aktarılmaz ve hiçbir ağ denemesi yapılmaz**; `traceparent` ve `X-Request-Id` yine taşınır, log satırlarında `trace_id`/`span_id` yine yazılır. Öteki standart değişkenler de okunur: `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_TRACES_EXPORTER` (`otlp` ya da `none`), `OTEL_TRACES_SAMPLER` (+`_ARG`; varsayılan `parentbased_always_on`), `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_SDK_DISABLED`. |

Okunmayan ya da emekli değişkenler: `NATIVE_BRIDGE_HMAC_SECRET` ve `NATIVE_BRIDGE_MTLS_CLIENT_SHA256` kaldırıldı ([web-handoff.md](docs/web-handoff.md)); `validate-env.mjs` yedi adlı değişkenin `NEXT_PUBLIC_` önekli hâlini (`DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `OIDC_CLIENT_SECRET`, `ACCOUNT_ACCESS_REDIS_PASSWORD`, `ACCOUNT_ACCESS_REDIS_TLS_KEY_FILE`, `CORE_API_URL`) tanımlı bulursa başlatmayı reddeder; başka `NEXT_PUBLIC_` değişkenleri denetlenmez. Yalnız geliştirme ve test için okunanlar: `TEST_DATABASE_URL`, `TEST_ACCOUNT_ACCESS_REDIS_URL`, `E2E_SERVER`, `E2E_PORT`, `E2E_MOCK_CORE_PORT`, `E2E_ERASURE_PORT`, `E2E_ERASURE_MOCK_CORE_PORT`, `RETIRED_HANDOFF_TEST_ORIGIN`, `EDGE_PATHS_TEST_ORIGIN`, `NEXT_DIST_DIR` ve `CI`.

### Migration'lar

`node scripts/migrate.mjs` ya da `pnpm db:migrate` yalnızca `migrations/NNNN_ad.sql` biçimindeki dosyaları ad sırasıyla uygular. Dört basamaklı numaradan sonraki ad küçük İngilizce harfler, rakamlar ve alt çizgilerden oluşur. Her dosya kendi transaction'ında ve advisory lock altında çalışır. Uygulananlar `account_center_schema_migrations` tablosuna yazılır, ikinci koşu bir şey yapmaz. Uygulama açılışta migration çalıştırmaz.

Her yeni migration için `migrations/verify/NNNN.verify.sql` dosyasına tek bir `SELECT CASE WHEN <koşul> THEN 1 ELSE 0 END;` sorgusu yazın. Sorgu tek değer döndürür. Yayın ajanı migration'dan önce `0`, hemen sonra ve aynı yayındaki sonraki migration'lardan sonra `1` bekler. Göç işi doğrulama dosyasını çalıştırmaz ve kaydetmez. `migrations/` kökünde biçime uymayan bir `.sql` dosyası varsa onu da çalıştırmaz, adını `database_migration_files_skipped` uyarısıyla loga yazar.

Ajan, yayındaki bütün migration'ların sorgularını ilki uygulanmadan önce koşar. Bu yüzden sorgu, aynı yayındaki önceki migration'lar henüz yokken de hata vermeden `0` dönmelidir. Örnek: `0011` `notes` tablosunu açıyor, `0012` ona sütun ekliyor. `0012`'nin sorgusunda `'public.notes'::regclass` tablo yokken hata verir ve yayın durur; `to_regclass('public.notes')` ise `NULL` döner, sorgu `0` der:

```sql
SELECT CASE WHEN EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = to_regclass('public.notes') AND attname = 'pinned' AND NOT attisdropped)
THEN 1 ELSE 0 END;
```

`scripts/migration-verify-files.test.mjs` bu yanıtları PostgreSQL'de sınar; her dosyayı, dosyası olan en eski migration'a kadar önceki her migration'dan önce de sorar. Sorgu önceki bir migration olmadan `0` diyemiyorsa (ör. düşürülen sütunu arıyorsa ya da bir tablonun satırlarını okuyorsa) o önceki migration production'a ayrı bir yayında çıkar; sonra testteki `needsReleased` listesine dosyanın numarası, o migration ve nedeni yazılır.

Sonraki bir yayında doğrulanan tabloyu ya da sütunu kaldırırsanız kaldıran migration'ı gerekçesiyle birlikte testteki `removedLater` listesine ekleyin. `information_schema` yalnız rolün yetkili olduğu nesneleri gösterdiğinden sorguda `pg_catalog` kullanın. Sütunları denetlerken `pg_attribute` içinde `NOT attisdropped` koşulunu ekleyin.

**Göç işi.** `node scripts/migrate.mjs` aynı imajın yalnız göç giriş noktasıdır; yayın hattı onu dağıtımdan önce tek seferlik bir kapta koşar ([ADR 0050](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0050-secrets-rotate-nightly-and-database-logins-alternate.md), [ADR 0105](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0105-production-changes-go-through-an-approved-github-pipeline-and-a-pull-agent-applies-them-on-the-server.md)). Port açmaz, veritabanı adresinden başka ayar okumaz: `DATABASE_MIGRATIONS_URL` (şemanın sahibi rol; yalnız göç işinin ortamında), yoksa `DATABASE_URL`. Kilit (`pg_advisory_xact_lock(781904214)`, dosya başına) ve dosyaların `SET LOCAL lock_timeout`'u aynıdır. Çıkış 0 (uygulandı ya da yapacak iş yok), 1 (göç ya da veritabanı hatası; başarısız dosyanın transaction'ı geri alınır), 2 (ayar). Stdout'un son satırı makinece okunur rapordur: `{"event":"migrations","ok":true,"from":…,"to":…,"latest":…,"applied":[…],…}` (dosya adları; `from`/`to` öncesi ve sonrası kayıtlı en yeni ad, yoksa `null`; `from` ilk kilitten önce okunur); hatada `"ok":false` ve `"error"`. Uygulama açılışta göç çalıştırmadığı için bu düzende yalnız okur/yazar rolüyle açılır.

**Eski imaj, yeni şema.** Geri alınan bir yayının migration'ları veritabanında kalır. Veritabanı imajdan yeniyse imaj hiçbir migration uygulamadan açılır; `/api/ready` yalnız o imajın istediği tabloları ve kayıtları arar. Yayın hattı önceki imaja buna güvenerek döner. Bu, imajın açıldığını söyler, her sorgusunun çalıştığını değil: önceki imajın kullandığı bir tabloyu ya da sütunu kaldıran migration sonraki bir yayına bırakılır.

## Test

```bash
pnpm check
```

`pnpm check`; lint, tip kontrolü, birim testleri (Vitest ve `scripts/*.test.mjs`) ve üretim derlemesini birlikte çalıştırır. Ayrı komutlar:

- `pnpm test:e2e`: Playwright (önce `pnpm exec playwright install chromium`); gerçek HTTPS, PostgreSQL migration'ı ve gerçek opak oturum kaydıyla. Projeler: `desktop`, `mobile`, `reduced-motion`, `account-deletion-enforce` (ikinci sunucu, `ACCOUNT_ERASURE_MODE=enforce`) ve `account-ui-matrix`; core sahte sunucuyla (`scripts/e2e-mock-core.mjs`) taklit edilir, erişilebilirlik axe-core ile taranır. Yerelde geliştirme sunucusuna karşı koşar; `pnpm build && E2E_SERVER=build pnpm test:e2e` CI'daki gibi derlenmiş uygulamaya karşı koşar.
- `pnpm test:retired-handoff` ve `pnpm test:edge-paths`: üretim derlemesiyle çalışan sunucuya karşı; sırasıyla `RETIRED_HANDOFF_TEST_ORIGIN` ve `EDGE_PATHS_TEST_ORIGIN` ister.
- PostgreSQL ve Redis entegrasyon testleri `TEST_DATABASE_URL` ve `TEST_ACCOUNT_ACCESS_REDIS_URL` tanımlıysa çalışır, tanımsızsa atlanır.
- `docker build -t account-center:local .` imajı yerelde derler.

Keycloak ve sky-account yanıtları ağ çağrısı yapılmadan `tests/fixtures/` altındaki fixture'larla sınanır; fixture'lar Keycloak 26.7.4 kaynağından türetilmiştir ([Keycloak sözleşmesi](docs/keycloak-26.7.4-contract.md#keycloak-sürümü-ve-fixturelar)).

## CI

Tek iş akışı vardır: [`.github/workflows/ci.yml`](.github/workflows/ci.yml); tek zorunlu kontrol `gate`'tir.

| İş | Ne yapar |
| --- | --- |
| `scope` | Kipi seçer: `main`'e açılan PR'da **fast** (her iş yalnız okuduğu yollar değiştiyse koşar; yalnız `docs/`, `examples/` ve `*.md` değişen PR'da test koşmaz), `main` push'unda, elle koşuda ve `full-ci` etiketli PR'da **full**, `main`'de aynı ağacı yeşil test etmiş `production` push'unda **tested** |
| `verify` | Lint, tip, birim ve entegrasyon testleri (PostgreSQL 18, Redis 7.4.2), derleme, derlenmiş sunucuda `test:retired-handoff` ve `test:edge-paths` |
| `browser` | Derlenmiş uygulamaya karşı Playwright, iki paralel iş |
| `migration-compatibility` | Migration'lar PostgreSQL 17 ve 18'de iki kez |
| `image` | Aday imajın derlenmesi ve smoke testi (migrate, prune, `/api/ready`, kenar yolları, `503` sayfası) |
| `publish` | `main` push'unda testler geçince aynı baytları yeniden derlemeden `main`, `main-<sha7>` ve `sha-<sha7>` olarak GHCR'ye yayınlar; `sha-<sha7>` başka bir imajı gösteriyorsa hiçbir şey basmadan durur |
| `scan` | Yayınlanan imajı Trivy ile tarar (HIGH, CRITICAL; code scanning'e yazar, kırmaz) |
| `promote` | `production` push'unda `main`'in test edilmiş digest'ini `production`, `production-<sha7>` ve `sha-<sha7>` etiketlerine kopyalar |
| `gate` | Seçilen bütün işlerin geçtiğini denetler |
| `deploy` | `production`'da `gate`'ten sonra Dokploy deploy hook'unu tetikler |

## Dağıtım

- **Dal modeli:** iş `main`'e PR ile girer. Yayın `main` → `production` tek squash commit'idir (`release/production-<tarih>-<konu>` dalı, PR tabanı `production`); `production` squash olduğu için `git log` değil ağaç karşılaştırılır. `main`'de başkasının yayınlanmamış işi varsa yayın hepsini taşır; önce sahiplerine sorulur. Ayrı bir sandbox ortamı yoktur.
- **İmaj:** `production` push'u yeni imaj derlemez; `main`'de test edilmiş imaj `production` etiketini alır ve Dokploy onu dağıtır. Ağaç `main`'de test edilmemişse (hotfix) aynı push tam kümeyi koşturur ve imajı derleyip yayınlar.
- **Sürüm:** yayın sihirbazı production'da koşan özeti doğruladıktan sonra `vX.Y.Z` Release'ini açar; [`surum.yml`](.github/workflows/surum.yml) e-skylab'ın ortak iş akışıyla ([ADR 0103](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0103-products-are-versioned-with-semver-and-a-release-tags-the-image-built-once-on-main.md)) aynı imaja `vX.Y.Z` (ve `vX.Y`, `vX`, `latest`) ekler, derlemez. PR başlıkları Conventional Commits biçimindedir ([`pr.yml`](.github/workflows/pr.yml)); not ve sürüm bunlardan hesaplanır. [`tarama.yml`](.github/workflows/tarama.yml) `production` ve `latest`'i haftada bir Trivy ile tarar (yalnız rapor).
- **Migration** deploy'dan önce, üretim imajının içinden çalıştırılır; temizlik işi saatte bir koşar. Ortam değişkenleri Dokploy uygulamasındadır; gizli değerler OpenBao referansıdır ([ADR 0049](https://github.com/skylab-kulubu/e-skylab/blob/main/docs/adr/0049-secrets-live-in-openbao-and-services-hold-references.md)).

Ayrıntılı sıra, doğrulama ve geri dönüş: [rollout-v2.md](docs/rollout-v2.md).

### Üretim işletimi

- Migration'lar üretim imajının içinden, yeni sürüm trafiğe alınmadan önce uygulanır (şemayı daraltan bir migration hariç; yedek ve geri yükleme provası gerekir):

  ```bash
  node scripts/migrate.mjs
  ```

- Süresi dolmuş veya iptal edilmiş kimlik materyalini temizleyen iş dağıtım zamanlayıcısında saatte bir, tekil görev olarak çalıştırılır ([saklama kılavuzu](docs/auth-retention-runbook.md)):

  ```bash
  node scripts/prune-auth.mjs
  ```

- `/api/health` yalnız proses canlılığını; `/api/ready` ortam yapılandırmasının ayrıştırılabildiğini, PostgreSQL tablolarını ve migration kayıtlarını ve gerekli erişim engeli sınırını doğrular. Trafik yalnız readiness başarılı olduğunda yönlendirilmelidir. İmajın `HEALTHCHECK`'i `/api/ready?gate=skip` sorar: erişim engeli Redis'i dışında aynı denetimler. Swarm sağlıksız görevi yeniden başlattığı için Redis kesintisi bütün kopyaları birden yeniden başlatmasın diye; Redis yokken `enforce` modunda kararlar yine `unavailable` döner. Atlama yalnız süreç erişim engelini en az bir kez hazır gördükten sonra geçerlidir: Redis'e hiç ulaşamayan yeni görev sağlıksız kalır, deploy eskisini tutar. Readiness PostgreSQL'i kendi tek bağlantısında okur (görev başına +1 bağlantı, 2 sn sınır): istek havuzu doluyken görev yük altında yeniden başlatılmaz. Parametresiz `/api/ready` deploy kapısı olarak kalır (CI smoke testi, yayın doğrulaması).
- **Log ve iz.** Sunucu tarafı her satır stdout'a tek bir JSON nesnesidir: `time` (UTC, ms), `level`, `msg`, `service`, istek içindeyse `request_id`, `trace_id`, `span_id`, ardından olayın alanları (`src/server/observability/log.ts`; migration ve temizlik işleri `scripts/json-log.mjs` ile aynı biçimi yazar). İstek kimliği `X-Request-Id`'dir: gelen değer yalnız `^[A-Za-z0-9._-]{1,128}$` ise kabul edilir, değilse yenisi üretilir; proxy her yanıta yazar (`src/proxy.ts`, `/api` dahil). Sunucu tarafı her `fetch` (Keycloak, core, SkyNotify) `traceparent` ve `X-Request-Id` taşır; yayıcı yalnız W3C Trace Context'tir, `baggage` yoktur (`src/instrumentation.ts`). Her HTTP isteğinin sonunda bir erişim satırı yazılır (`msg` `http request`; `method`, `route` şablonu ya da `unmatched`, `status`, `duration_ms`, `request_id`, `trace_id`; 5xx `error`; `/api/health` ve `/api/ready` yazmaz; yol, sorgu ve adres yok — `src/server/observability/access-log.ts`). İz dışa aktarımı yalnız `OTEL_EXPORTER_OTLP_ENDPOINT` tanımlıysa açılır; dışa giden span'lerde URL'ler sorgusuz, hata olayları yalnız türüyle, durum iletisiz gider (`span-export.ts`), SIGTERM'de çıkış son span'ler gönderilene kadar (en çok 3 sn) bekler.
- Keycloak kullanıcı token'ı sözleşmesi `aud` için yalnız `{account, core}` ve `{account, core, skynotify}` kümelerini kabul eder. `core` audience'ına geçişte kabul edilen eski `{account}` kümesi ve `token_audience_legacy` log olayı kaldırıldı: eski biçimli token reddedilir ([Keycloak sözleşmesi](docs/keycloak-26.7.4-contract.md#geçiş-sırası)).

## Güvenlik ve kişisel veri ilkeleri

- Authorization Code + S256 PKCE + PAR zorunludur; authorization scope tam olarak `openid`'dır.
- Keycloak token'ları tarayıcıya verilmez. Tarayıcıdaki çerezler yalnız opak tutamaklardır (`__Host-sky-account` ve akış çerezleri; `Secure`, `HttpOnly`, domain'siz). Oturum tutamağının veritabanında yalnız SHA-256 özeti tutulur; token setleri ve Sudo kanıtı AES-256-GCM ile şifrelidir.
- Gizli anahtarlar `NEXT_PUBLIC_` değişkenlerine konamaz ve istemci paketine giremez.
- Parola, geçiş anahtarı, TOTP, e-posta ve kullanıcı adı değişiklikleri sky-account SPI ile yapılır; BFF beş dakikalık, şifreli saklanan bir Sudo modu kanıtı olmadan hassas değişiklikleri iletmez. Hesap Merkezi parola saklamaz. Parola, kod, sır ya da attestation hiçbir log ya da yanıta yazılmaz (`src/server/auth/logging.ts` anahtar adına göre karartır).
- Keycloak'a gönderilen tek application-initiated action YTÜ hesabı bağlamadır (`kc_action=idp_link`, yalnız `YTU_IDP_ALIAS` için); başka hiçbir `kc_action` istek gövdesine giremez.
- Credential kimlikleri ve Keycloak oturum kimlikleri tarayıcıya verilmez; yalnız oturuma bağlı HMAC referansları görünür. Oturum listesindeki IP adresleri tarayıcıya çıkmaz.
- IP adresi saklanmaz ve loglanmaz: anonim giriş hız sınırı için istemci adresi `SESSION_SECRET` ile HMAC'lenir, yalnız özet PostgreSQL'e yazılır ([kenar güveni](docs/auth-edge-trust.md#kimlik-ve-saklama)).
- Saklama (saatlik `prune-auth`): tüketilmiş ya da süresi dolmuş giriş transaction'ları 1 saat, biten oturumlar şifreli token'larıyla birlikte 24 saat sonra silinir; onaylanmamış silme niyetleri beş dakikalık pencere bitince gider; "Bir daha gösterme" kayıtları 12 ay tutulur ([saklama kılavuzu](docs/auth-retention-runbook.md)).
- Hesap erişim engeli doğrulanamazsa kimlik doğrulanmış işler güvenli biçimde `503` ile kapanır; çıkış ve temizlik yolları çalışmaya devam eder.
- `/internal/*` her zaman `404`'tür; `/.well-known/*` giriş yönlendirmesinden muaftır ([kenar güveni](docs/auth-edge-trust.md)). Güvenlik başlıkları `next.config.ts`'te, istek başına nonce'lu CSP `src/proxy.ts`'tedir.

**Güvenlik açığı bildirimi:** açığı herkese açık issue olarak yazma; `info@yildizskylab.com` adresine e-postayla bildir.

## Ürün sınırları

- Telefon (salt okunur görünüm dışında), öğrenci kartı bağlama, kulüp rolleri, SkyPass ve etkinlik verileri Core'un alanıdır.
- Hesap Merkezi Keycloak'ın yerine geçmez ve kullanıcı parolası saklamaz.
- Yönetim paneli (`admin.yildizskylab.com`, core-frontend) kulüp operasyon panelidir; kişisel hesap güvenliği orada yönetilmez. Gruplar ve roller de Hesap Merkezi'nden değiştirilmez.
- Mobil uygulama entegrasyonu ayrı, sürümlü bir sözleşmeyle yapılır.

## Katkı

- `main`'den dal açılır, PR `main`'e açılır; `production`'a doğrudan iş girmez. Geçmiş yeniden yazılmaz (force-push yok); dalı güncellemek için `main` içeri birleştirilir.
- Tek zorunlu kontrol `gate`'tir; tam kümeyi PR'da koşturmak için `full-ci` etiketi kullanılır.
- Commit ve PR başlıkları Türkçedir ve çoğu ürün ya da konu adıyla başlar (ör. `Hesap merkezi: …`, `Oturum: …`).
- Ortak bileşen ya da görünüm değişikliği gerekiyorsa `skylcn-ui` deposunda yapılır.
- Repoda CODEOWNERS yoktur; mimari bir değişiklik platformu etkiliyorsa önce e-skylab'da ADR açılır.

## Ayrıntılı belgeler

- [Mimari ve güven sınırları](docs/architecture.md)
- [Keycloak 26.7.4 sözleşmesi](docs/keycloak-26.7.4-contract.md)
- [sky-account API v1 sözleşmesi](docs/sky-account-api.md) (kaynak: [e-skylab-keycloak](https://github.com/skylab-kulubu/e-skylab-keycloak/blob/main/docs/sky-account-api.md))
- [Hesap işlemleri: kimlik, e-posta, parola, TOTP ve passkey](docs/account-actions.md)
- [Web handoff (SkyApp'ten `my.`'ye)](docs/web-handoff.md)
- [Hesap silme ve anonimleştirme](docs/account-deletion.md)
- [Kenar güveni, `/internal` ve `/.well-known`](docs/auth-edge-trust.md)
- [Kimlik materyali saklama ve temizlik kılavuzu](docs/auth-retention-runbook.md)
- [v2 yayın kaydı ve işletim](docs/rollout-v2.md)

Sözlük (Sudo mode, sky-account SPI, Web handoff, Verified YTÜ account…) ve mimari kararlar (ADR) [`skylab-kulubu/e-skylab`](https://github.com/skylab-kulubu/e-skylab) deposundadır; bütün platformun birlikte kurulumu da oradadır.

## Lisans

MIT — bkz. [LICENSE](LICENSE).

## Katkıda bulunanlar

Projeye katkı veren kişiler GitHub commit geçmişinden otomatik olarak
listelenir.

<a href="https://github.com/skylab-kulubu/account-center/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=skylab-kulubu/account-center" alt="Katkıda bulunanlar" />
</a>

## Geliştiren ekip

<div align="center">
  <p>SKY LAB Hesap Merkezi, kulüp ekiplerinin ürün geri bildirimleriyle <strong>WebLab</strong> tarafından geliştirilmektedir.</p>
  <a href="https://github.com/skylab-kulubu">
    <img src="https://raw.githubusercontent.com/skylab-kulubu/skylab-assets/main/logos/arge/weblab/weblab-colored.svg" alt="SKY LAB WebLab" width="150" />
  </a>
</div>
