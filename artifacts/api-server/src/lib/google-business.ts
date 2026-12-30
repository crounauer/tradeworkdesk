export type GoogleBusinessLocation = {
  accountName: string;
  locationId: string;
  locationName: string;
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

export async function fetchGoogleBusinessLocations(accessToken: string): Promise<GoogleBusinessLocation[]> {
  const accounts: Array<{ name?: string }> = [];
  let accountPageToken: string | undefined;

  do {
    const accountsUrl = new URL("https://mybusinessaccountmanagement.googleapis.com/v1/accounts");
    accountsUrl.searchParams.set("pageSize", "20");
    if (accountPageToken) accountsUrl.searchParams.set("pageToken", accountPageToken);

    const accountsPage = await getGoogleJson<{
      accounts?: Array<{ name?: string }>;
      nextPageToken?: string;
    }>(accountsUrl, accessToken);
    accounts.push(...(accountsPage.accounts || []));
    accountPageToken = accountsPage.nextPageToken;
  } while (accountPageToken);

  const locations: GoogleBusinessLocation[] = [];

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
        const match = resourceName.match(/^accounts\/[^/]+\/locations\/([^/]+)$/);
        if (!match) continue;

        const locationId = match[1];
        locations.push({
          accountName,
          locationId,
          locationName: String(location.title || locationId).trim() || locationId,
        });
      }

      locationPageToken = locationsPage.nextPageToken;
    } while (locationPageToken);
  }

  return locations;
}
