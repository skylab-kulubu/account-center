// @vitest-environment node

import { describe, expect, it } from "vitest";
import { toAccessRequestProblem } from "@/server/access-requests/problem";
import { toAppPreferencesProblem } from "@/server/app-preferences/http";
import { toClubProfileProblem } from "@/server/club-profile/problem";
import { toCommunicationPreferencesProblem } from "@/server/communication-preferences/problem";
import { CoreAccessRequestError } from "@/server/core/access-requests-client";
import { CoreAppPreferencesError } from "@/server/core/app-preferences-client";
import { CoreCommunicationPreferencesError } from "@/server/core/communication-preferences-client";
import { CoreProfileContractError, CoreProfileUnavailableError } from "@/server/core/profile-client";
import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import { toInboxProblem } from "@/server/inbox/problem";
import { KeycloakAccountUnavailableError } from "@/server/keycloak-account/adapter";
import { toAppleWalletProblem, toSkyPassWalletProblem } from "@/server/skypass-wallet/problem";
import { SkyNotifyInboxError } from "@/server/skynotify/inbox-client";

const problems = [
  ["club profile", toClubProfileProblem, [new CoreProfileUnavailableError(), new CoreProfileContractError()], "Kulüp profili yüklenemedi"],
  ["preferences", toCommunicationPreferencesProblem,
    [new CoreCommunicationPreferencesError("unavailable"), new CoreCommunicationPreferencesError("contract")], "Tercihler yüklenemedi"],
  ["access requests", toAccessRequestProblem,
    [new CoreAccessRequestError("unavailable"), new CoreAccessRequestError("contract")], "Ekip talepleri yüklenemedi"],
  ["inbox", toInboxProblem, [new SkyNotifyInboxError("unavailable"), new SkyNotifyInboxError("contract")], "Bildirimler yüklenemedi"],
  ["app preferences", toAppPreferencesProblem,
    [new CoreAppPreferencesError("unavailable"), new CoreAppPreferencesError("contract")], "Uygulama ayarları yüklenemedi"],
  ["wallet", toSkyPassWalletProblem, [new CoreSkyPassWalletError("unavailable"), new CoreSkyPassWalletError("contract")], "Google Cüzdan açılamadı"],
  ["apple wallet", toAppleWalletProblem, [new CoreSkyPassWalletError("unavailable"), new CoreSkyPassWalletError("contract")], "Apple Cüzdan kartı alınamadı"],
] as const;

describe("problem titles name the operation that failed", () => {
  it.each(problems)("%s", (_name, toProblem, errors, readTitle) => {
    for (const error of [...errors, new KeycloakAccountUnavailableError()]) {
      expect(toProblem(error).title).toBe(readTitle);
      expect(toProblem(error, "Kaydedilemedi").title).toBe("Kaydedilemedi");
    }
  });
});
