/**
 * Curated, human-language catalog of the client roles SKY LAB applications
 * check today. The Permissions view renders a role through this catalog; a
 * role that is not listed here is never shown as a headline permission and
 * only appears as a raw code inside the collapsed "Teknik ayrıntılar" block.
 *
 * Sources: each application's authorization code (core `internal/authz`,
 * forms-backend `ProviderRoleClaims`, skynotify-backend `RequireAnyPermission`,
 * skymail-backend `resource_access.skymail`, the Place backend's
 * `resource_access.place`) and the roles e-skylab-keycloak seeds
 * (`config/reconcile-account-center.sh`, `config/role-groups.json`,
 * `config/app-assignments.json`, `config/inscribed-cms-roles.sh`,
 * `config/site-editor-grants.sh`). Service-account-only roles are left out:
 * no person holds them. The catalog is informational only: nothing in
 * Account Center grants or checks these roles.
 */

export type PermissionLabel = Readonly<{
  /** Short noun phrase shown as the row title. */
  label: string;
  /** One informal sentence explaining what the person can do. */
  description: string;
}>;

export type ApplicationDefinition = Readonly<{
  /** Canonical Keycloak client id first, then legacy aliases carrying the same roles. */
  clientIds: readonly string[];
  name: string;
  description: string;
  roles: Readonly<Record<string, PermissionLabel>>;
}>;

export const applicationCatalog: readonly ApplicationDefinition[] = [
  {
    clientIds: ["core"],
    name: "SKY LAB hesabı",
    description: "Panelde ve SkyApp’te geçerli kulüp yetkilerin.",
    roles: {
      "global:read": {
        label: "Salt okur denetim",
        description: "Paneldeki bütün kayıtları okuyabilirsin; hiçbir şeyi değiştiremezsin.",
      },
      "audit:read": {
        label: "Denetim kaydı",
        description: "Ekiplerin denetim kaydını okuyabilirsin.",
      },
      "users:read": {
        label: "Kişi dizinini görme",
        description: "Panelde kayıtlı kişilerin listesini ve kişi kartlarını görebilirsin.",
      },
      "users:manage": {
        label: "Kişi yönetimi",
        description: "Kişileri görebilir ve kayıtlarını yönetebilirsin.",
      },
      "groups:manage": {
        label: "Grup yönetimi",
        description: "Grupları ve ekip üyeliklerini görebilir ve yönetebilirsin.",
      },
      "event:manage": {
        label: "Etkinlik yönetimi",
        description: "Her ekibin etkinliklerini, etkinlik günlerini ve oturumlarını yönetebilir, kapı görevlisi atayabilirsin.",
      },
      "season:manage": {
        label: "Sezon yönetimi",
        description: "Sezonları oluşturabilir, değiştirebilir ve silebilirsin.",
      },
      "ticket:manage": {
        label: "Bilet yönetimi",
        description: "Her etkinliğin biletlerini görebilir ve atayabilirsin.",
      },
      "ticket:validate": {
        label: "Kapı girişi",
        description: "Her etkinlikte bilet doğrulayıp kapı girişi yapabilirsin.",
      },
      "competition:manage": {
        label: "Yarışma yönetimi",
        description: "Her ekibin yarışmalarını ve yarışmacılarını yönetebilirsin.",
      },
      "competitor:manage": {
        label: "Yarışmacı yönetimi",
        description: "Her yarışmacıyı görebilir ve yönetebilirsin.",
      },
      "news:approve": {
        label: "Haber onayı",
        description: "Her ekibin ve kulübün haberini onaylayabilir, geri gönderebilir, reddedebilir ya da öne çıkarabilirsin.",
      },
      "news:manage": {
        label: "Haber yönetimi",
        description: "Her ekibin ve kulübün haberini yazabilir, arşivleyebilir ve arşivden geri getirebilirsin.",
      },
      "workspace:manage": {
        label: "Çalışma alanı yönetimi",
        description: "Her ekibin çalışma alanını yönetebilirsin: toplantı, yoklama, görev ve değerlendirme.",
      },
      "subject-request:manage": {
        label: "Kişisel veri başvuruları",
        description: "Kişisel veri başvurularının kaydını görebilir ve yönetebilirsin.",
      },
      "media:manage": {
        label: "Medya yönetimi",
        description: "Yüklenen medyayı listeleyebilir ve silebilirsin.",
      },
      "media:private:read": {
        label: "Özel medyayı açma",
        description: "Sertifika dosyaları gibi özel medyayı açabilirsin.",
      },
      "github:activity:read": {
        label: "GitHub etkinliği",
        description: "Kulübün GitHub etkinliğini, özel depolar dahil görebilirsin.",
      },
      "url:access": {
        label: "Kısa bağlantı aracı",
        description: "skyl.app kısa bağlantıları oluşturabilir; kendi bağlantılarını görebilir, düzenleyebilir ve kaldırabilirsin.",
      },
      "url:create": {
        label: "Kısa bağlantı oluşturma",
        description: "skyl.app üzerinde kısa bağlantı oluşturabilirsin.",
      },
      "url:get": {
        label: "Kısa bağlantılarını görme",
        description: "Kendi oluşturduğun kısa bağlantıları listeleyebilirsin.",
      },
      "url:update": {
        label: "Kısa bağlantılarını düzenleme",
        description: "Kendi kısa bağlantılarının hedefini değiştirebilirsin.",
      },
      "url:delete": {
        label: "Kısa bağlantılarını kaldırma",
        description: "Kendi kısa bağlantılarını silebilirsin.",
      },
      "url:moderator": {
        label: "Kısa bağlantı moderatörlüğü",
        description: "Herkesin kısa bağlantılarını görebilir, düzenleyebilir ve kaldırabilirsin.",
      },
      "certificate:manage": {
        label: "Sertifika yönetimi",
        description: "Her ekibin sertifikalarını ve sertifika şablonlarını yönetebilirsin.",
      },
      "certificate:issue": {
        label: "Sertifika verme",
        description: "Üyesi olduğun ekiplerin etkinliklerinde katılım sertifikası verebilirsin.",
      },
      "certificate:revoke": {
        label: "Sertifika iptal etme",
        description: "Üyesi olduğun ekiplerin etkinliklerinde verilmiş sertifikaları iptal edebilirsin.",
      },
      "certificate:template:manage": {
        label: "Sertifika şablonu yönetimi",
        description: "Ekiplerin için sertifika şablonu oluşturabilir ve düzenleyebilirsin.",
      },
      "certificate:binding:manage": {
        label: "Sertifika şablonu atama",
        description: "Ekiplerinin etkinliklerinde hangi sertifika şablonunun kullanılacağını seçebilirsin.",
      },
    },
  },
  {
    // The panel's login client: `admin` in production, `superadmin` in the sandbox realm.
    clientIds: ["admin", "superadmin"],
    name: "Yönetim paneli",
    description: "Paneldeki yetkilerin çoğu SKY LAB hesabı rollerinden ve ekip üyeliğinden gelir.",
    roles: {
      "content:read": {
        label: "İçerik okuma",
        description: "Panelin CMS içeriğini görebilirsin.",
      },
      "content:write": {
        label: "İçerik yazma",
        description: "Panelden CMS içeriği yazabilir ve değiştirebilirsin.",
      },
    },
  },
  {
    clientIds: ["forms", "skyforms", "dotnet"],
    name: "Forms",
    description: "Kulübün form ve başvuru aracı.",
    roles: {
      "skyforms:access": {
        label: "Forms’a giriş",
        description: "Forms’un form ekranlarını açabilir, iş birlikçisi olduğun formlarla çalışabilirsin.",
      },
      "skyforms:form:manage": {
        label: "Form yönetimi",
        description: "Form oluşturabilir, düzenleyebilir ve yanıtlarını görebilirsin.",
      },
      "skyforms:response:manage": {
        label: "Yanıt yönetimi",
        description: "Forms bu yetkiyi şu an kullanmıyor; bir formun yanıtlarına iş birlikçisiysen erişirsin.",
      },
      "skyforms:feedback:manage": {
        label: "Geri bildirim yönetimi",
        description: "Forms bu yetkiyi şu an kullanmıyor; bir formun geri bildirimlerine iş birlikçisiysen erişirsin.",
      },
      "skyforms:read-all": {
        label: "Bütün formları okuma",
        description: "Her formu, yanıtlarını ve iş akışlarını okuma yetkisi; değiştiremezsin. Forms bu yetkiyi şu an uygulamıyor.",
      },
      "skyforms:*": {
        label: "Tüm formlarda tam yetki",
        description: "İş birlikçisi olmasan da her formu, yanıtlarını ve iş akışlarını yönetebilirsin.",
      },
    },
  },
  {
    clientIds: ["skynotify"],
    name: "Notify",
    description: "Kulübün toplu e-posta ve duyuru aracı.",
    roles: {
      "skynotify:access": {
        label: "Notify’a giriş",
        description: "Notify arayüzünü açabilirsin.",
      },
      "skynotify:templates:read": {
        label: "Şablonları görme",
        description: "E-posta şablonlarını görüntüleyebilirsin.",
      },
      "skynotify:templates:write": {
        label: "Şablon düzenleme",
        description: "E-posta şablonu oluşturabilir, düzenleyebilir ve silebilirsin.",
      },
      "skynotify:lists:read": {
        label: "Alıcı listelerini görme",
        description: "Alıcı listelerini ve içindeki kişileri görüntüleyebilirsin.",
      },
      "skynotify:lists:write": {
        label: "Alıcı listesi yönetimi",
        description: "Alıcı listesi oluşturabilir, kişi ekleyip çıkarabilirsin.",
      },
      "skynotify:mails:read": {
        label: "Gönderimleri görme",
        description: "Planlanan ve gönderilen e-postaları ve kuyruklarını görüntüleyebilirsin.",
      },
      "skynotify:mails:write": {
        label: "E-posta gönderme",
        description: "Toplu ya da tekil e-posta gönderimi oluşturabilirsin; başkalarının toplu gönderimlerinin içeriğini de okursun.",
      },
      "skynotify:mails:send": {
        label: "Gönderim başlatma",
        description: "Hazırlanan gönderimleri yola çıkarabilirsin.",
      },
      "skynotify:mails:approve": {
        label: "Gönderim onayı",
        description: "Onay bekleyen gönderimleri onaylayabilir ya da reddedebilirsin.",
      },
      "skynotify:system-mails:read": {
        label: "Sistem e-postalarını okuma",
        description: "Kişilere tek tek giden sistem e-postalarının içeriğini görebilirsin.",
      },
      "skynotify:audit:read": {
        label: "İçerik açılış kaydı",
        description: "Gizlenmiş gönderim içeriğini kimin açtığını görebilirsin.",
      },
      "skynotify:suppressions:manage": {
        label: "Engellenen adresler",
        description: "Engellenen adres listesini görebilir, kalıcı ret kaydını kaldırabilirsin.",
      },
      "skynotify:unsubscribes:reactivate": {
        label: "Abonelik çıkışını geri alma",
        description: "Kişi isteyince ya da bir hata olunca bir adresin abonelik çıkışını gerekçe yazarak geri alabilirsin.",
      },
    },
  },
  {
    clientIds: ["skymail"],
    name: "SkyMail",
    description: "Kulüp adresleri ve info@ ortak kutusu.",
    roles: {
      "skymail:use": {
        label: "Kendi kulüp adresin",
        description: "Sana verilmiş kulüp adresine gelen e-postaları okuyup yanıtlayabilirsin.",
      },
      "skymail:manage": {
        label: "Ortak kutu ve kulüp adresleri",
        description: "info@ ve sahipsiz e-postaları okuyup yanıtlayabilir, atayabilir; kişilere kulüp adresi verebilir ve geri alabilirsin.",
      },
      "skymail:read": {
        label: "Salt okur denetim",
        description: "Bütün kutuları ve adres kayıtlarını görebilirsin; hiçbir şeyi değiştiremezsin.",
      },
    },
  },
  {
    clientIds: ["skycloud"],
    name: "SkyCloud",
    description: "Kulübün dosya bulutu (Nextcloud).",
    roles: {
      "skycloud:access": {
        label: "SkyCloud’a giriş",
        description: "SkyCloud’u açıp ekip dosyalarıyla çalışabilirsin.",
      },
      admin: {
        label: "SkyCloud yöneticisi",
        description: "SkyCloud’u yönetebilir; kullanıcıları ve paylaşımları düzenleyebilirsin.",
      },
    },
  },
  {
    clientIds: ["place"],
    name: "YıldızPlace",
    description: "Kulübün ortak piksel tuvali.",
    roles: {
      "place:admin": {
        label: "Yönetici",
        description: "YıldızPlace’e yönetici olarak girebilirsin.",
      },
      "place:moderator": {
        label: "Moderatör",
        description: "YıldızPlace’e moderatör olarak girebilirsin.",
      },
    },
  },
  {
    // SkyApp's CMS roles are composites of the main site's (e-skylab-keycloak config/skyapp-cms-editor.sh):
    // nobody is granted them directly, a main site editor holds them through frontend-main.
    clientIds: ["skyapp"],
    name: "SkyApp",
    description: "Kulübün mobil uygulaması; buradaki yetkiler ana sitedeki editörlüğünden gelir.",
    roles: {
      "cms:access": {
        label: "Uygulamadan içerik düzenleme",
        description: "SkyApp’ten ana sitenin haberlerini ve ekip sayfalarını düzenleyebilirsin.",
      },
      "client:admin": {
        label: "Bütün ekip sayfaları",
        description: "SkyApp’ten her ekibin sayfasını düzenleyebilirsin.",
      },
      "content:read": {
        label: "İçerik okuma",
        description: "SkyApp’te ana sitenin CMS içeriğini okuyabilirsin.",
      },
      "content:write": {
        label: "İçerik yazma",
        description: "SkyApp’ten ana sitenin CMS içeriğini yazabilirsin.",
      },
    },
  },
  {
    clientIds: ["cloudflare-zero-trust"],
    name: "Kulüp iç araçları",
    description: "Cloudflare Access ile korunan araçlar.",
    roles: {
      "cloudflare:zero-trust:access": {
        label: "İç araçlara giriş",
        description: "Cloudflare Access ile korunan kulüp araçlarını açabilirsin.",
      },
    },
  },
];

/**
 * Roles a Site client (`frontend-main`, `frontend-arge`, …) may carry. CMS
 * editor access is granted per site, so the same code appears under
 * different client ids and is labelled with that site's name.
 */
export const siteRoleCatalog: Readonly<Record<string, PermissionLabel>> = {
  "cms:access": {
    label: "İçerik düzenleme",
    description: "Bu sitenin sayfalarını düzenleyebilirsin; hangi ekip sayfalarını değiştirebileceğin ekip üyeliğine bağlı.",
  },
  "client:admin": {
    label: "Site yönetimi",
    description: "Bu sitenin her ekip sayfasını düzenleyebilir ve site ayarlarını değiştirebilirsin.",
  },
  "content:read": {
    label: "İçerik okuma",
    description: "Bu sitenin CMS içeriğini okuyabilirsin.",
  },
  "content:write": {
    label: "İçerik yazma",
    description: "Bu sitenin CMS içeriğini yazabilir ve değiştirebilirsin.",
  },
};

/** Human names of the Site clients known today; other site clients render with their client id. */
export const siteClientNames: Readonly<Record<string, string>> = {
  "frontend-main": "yildizskylab.com",
  "frontend-arge": "AR-GE sitesi",
  "frontend-artlab": "ARTLAB sitesi",
  "frontend-yildizjam": "Yıldız Jam sitesi",
  "frontend-skydays": "SKYDAYS sitesi",
};

/**
 * Keycloak's own clients. Their roles (`manage-account`, `view-profile`,
 * `manage-account-links`, …) describe the identity provider, not a SKY LAB
 * application, so the Permissions view leaves them out entirely.
 */
export const keycloakInternalClientIds: ReadonlySet<string> = new Set([
  "account",
  "account-console",
  "admin-cli",
  "broker",
  "realm-management",
  "security-admin-console",
]);
