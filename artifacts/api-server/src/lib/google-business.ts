export type GoogleBusinessLocation = {
  accountName: string;
  locationId: string;
  locationName: string;
};

type GoogleBusinessAccount = {
  name?: string;
  type?: string;
};

async function getGoogleJson<T>(url: URL, accessToken: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Google Business API request failed (${response.status}): ${errBody}`);
  }

  return response.json() as Promise<T>;
}

async function fetchGoogleBusinessAccounts(accessToken: string): Promise<GoogleBusinessAccount[]> {
  const accounts = new Map<string, GoogleBusinessAccount>();
  const pendingParents: Array<string | undefined> = [undefined];
  const visitedParents = new Set<string>();

  while (pendingParents.length > 0) {
    const parentAccount = pendingParents.shift();
    const visitedKey = parentAccount || "-";
    if (visitedParents.has(visitedKey)) continue;
    visitedParents.add(visitedKey);

    let accountPageToken: string | undefined;
    do {
      const accountsUrl = new URL("https://mybusinessaccountmanagement.googleapis.com/v1/accounts");
      accountsUrl.searchParams.set("pageSize", "20");
      if (parentAccount) accountsUrl.searchParams.set("parentAccount", parentAccount);
      if (accountPageToken) accountsUrl.searchParams.set("pageToken", accountPageToken);

      const accountsPage = await getGoogleJson<{
        accounts?: GoogleBusinessAccount[];
        nextPageToken?: string;
      }>(accountsUrl, accessToken);

      for (const account of accountsPage.accounts || []) {
        const accountName = String(account.name || "").trim();
        if (!/^accounts\/[^/]+$/.test(accountName)) continue;
        accounts.set(accountName, account);
        if (account.type === "ORGANIZATION" || account.type === "USER_GROUP") {
          pendingParents.push(accountName);
        }
      }
      accountPageToken = accountsPage.nextPageToken;
    } while (accountPageToken);
  }

  return Array.from(accounts.values());
}

function googleLocationId(resourceName: string): string {
  const value = resourceName.trim();
  const currentMatch = value.match(/^locations\/([^/]+)$/);
  if (currentMatch) return currentMatch[1];

  const legacyMatch = value.match(/^accounts\/[^/]+\/locations\/([^/]+)$/);
  if (legacyMatch) return legacyMatch[1];

  throw new Error("Google Business Information API returned an unrecognized location name");
}

export async function fetchGoogleBusinessLocations(accessToken: string): Promise<GoogleBusinessLocation[]> {
  const accounts = await fetchGoogleBusinessAccounts(accessToken);

  const locations = new Map<string, GoogleBusinessLocation>();

  for (const account of accounts) {
    const accountName = String(account.name || "").trim();
    if (!/^accounts\/[^/]+$/.test(accountName)) continue;

    let locationPageToken: string | undefined;
    do {
      const locationsUrl = new URL(
        `https://mybusinessbusinessinformation.googleapis.com/v1/${accountName}/locations`,
      );
      locationsUrl.searchParams.set("pageSize", "100");
      locationsUrl.searchParams.set("readMask", "name,title");
      if (locationPageToken) locationsUrl.searchParams.set("pageToken", locationPageToken);

      const locationsPage = await getGoogleJson<{
        locations?: Array<{ name?: string; title?: string }>;
        nextPageToken?: string;
      }>(locationsUrl, accessToken);

      for (const location of locationsPage.locations || []) {
        const resourceName = String(location.name || "").trim();
        const locationId = googleLocationId(resourceName);
        if (!locations.has(locationId)) {
          locations.set(locationId, {
            accountName,
            locationId,
            locationName: String(location.title || locationId).trim() || locationId,
          });
        }
      }

      locationPageToken = locationsPage.nextPageToken;
    } while (locationPageToken);
  }

  return Array.from(locations.values());
}
