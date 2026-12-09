import { bootInkluraNativeLogin } from "./native-login-inklura-core.client";
import { bootLegacyNativeLogin } from "./native-login-legacy-core.client";

const INKLURA_NATIVE_LOGIN_HOSTS = [
  "caisse.bzh",
  "catalogue.inklura.fr",
  "design.inklura.fr",
  "designer.inklura.fr",
  "editor.inklura.fr",
  "floorplan.inklura.fr",
  "games.inklura.fr",
  "immobilier.inklura.fr",
  "livechat.inklura.fr",
  "location.inklura.fr",
  "mail.inklura.fr",
  "maildesigner.inklura.fr",
  "onboarding.inklura.fr",
  "onboarding.staging.inklura.fr",
  "plugins.inklura.fr",
  "portfolio.inklura.fr",
  "pos.inklura.fr",
  "roadmap.inklura.fr",
  "seo.inklura.fr",
  "share.inklura.fr",
  "smsdesigner.inklura.fr",
  "support.inklura.fr",
  "wp-plugins.inklura.fr",
  "www.caisse.bzh",
];

if (INKLURA_NATIVE_LOGIN_HOSTS.indexOf(location.hostname) < 0) {
  bootLegacyNativeLogin();
} else {
  bootInkluraNativeLogin();
}
