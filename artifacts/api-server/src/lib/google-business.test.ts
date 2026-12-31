import assert from "node:assert/strict";
import test from "node:test";
import { fetchGoogleBusinessLocations } from "./google-business";

test("lists Google Business locations using current APIs and follows pagination", async (t) => {
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer token");

    if (url.hostname === "mybusinessaccountmanagement.googleapis.com") {
      assert.equal(url.pathname, "/v1/accounts");
      assert.equal(url.searchParams.get("pageSize"), "20");
      if (url.searchParams.get("pageToken") === "accounts-next") {
        return Response.json({ accounts: [{ name: "accounts/2" }] });
      }
      return Response.json({
        accounts: [{ name: "accounts/1" }],
        nextPageToken: "accounts-next",
      });
    }

    assert.equal(url.hostname, "mybusinessbusinessinformation.googleapis.com");
    assert.equal(url.searchParams.get("pageSize"), "100");
    assert.equal(url.searchParams.get("readMask"), "name,title");
    if (url.pathname === "/v1/accounts/1/locations" && url.searchParams.get("pageToken") === "locations-next") {
      return Response.json({
        locations: [{ name: "locations/101", title: "Main depot" }],
      });
    }
    if (url.pathname === "/v1/accounts/1/locations") {
      return Response.json({
        locations: [{ name: "locations/100", title: "Workshop" }],
        nextPageToken: "locations-next",
      });
    }
    assert.equal(url.pathname, "/v1/accounts/2/locations");
    return Response.json({ locations: [{ name: "locations/200" }] });
  });

  assert.deepEqual(await fetchGoogleBusinessLocations("token"), [
    { accountName: "accounts/1", locationId: "100", locationName: "Workshop" },
    { accountName: "accounts/1", locationId: "101", locationName: "Main depot" },
    { accountName: "accounts/2", locationId: "200", locationName: "200" },
  ]);
  assert.equal(requests.length, 5);
});

test("surfaces Google Business API errors instead of treating them as empty locations", async (t) => {
  let requestCount = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requestCount += 1;
    if (requestCount === 1) return Response.json({ accounts: [{ name: "accounts/1" }] });
    return new Response("Business Information API has not been enabled", { status: 403 });
  });

  await assert.rejects(
    fetchGoogleBusinessLocations("token"),
    /Google Business API request failed \(403\): Business Information API has not been enabled/,
  );
  assert.equal(requestCount, 2);
});

test("discovers accounts nested below organizations and de-duplicates indirect locations", async (t) => {
  const parentRequests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "mybusinessaccountmanagement.googleapis.com") {
      const parentAccount = url.searchParams.get("parentAccount");
      parentRequests.push(parentAccount || "root");
      if (!parentAccount) {
        return Response.json({
          accounts: [
            { name: "accounts/personal", type: "PERSONAL" },
            { name: "accounts/org", type: "ORGANIZATION" },
          ],
        });
      }
      assert.equal(parentAccount, "accounts/org");
      return Response.json({
        accounts: [{ name: "accounts/group", type: "LOCATION_GROUP" }],
      });
    }

    assert.equal(url.hostname, "mybusinessbusinessinformation.googleapis.com");
    if (url.pathname === "/v1/accounts/personal/locations") {
      return Response.json({ locations: [{ name: "locations/shared", title: "Shared profile" }] });
    }
    if (url.pathname === "/v1/accounts/org/locations") return Response.json({});
    assert.equal(url.pathname, "/v1/accounts/group/locations");
    return Response.json({
      locations: [
        { name: "locations/shared", title: "Shared profile" },
        { name: "locations/indirect", title: "Indirect profile" },
      ],
    });
  });

  assert.deepEqual(await fetchGoogleBusinessLocations("token"), [
    { accountName: "accounts/personal", locationId: "shared", locationName: "Shared profile" },
    { accountName: "accounts/group", locationId: "indirect", locationName: "Indirect profile" },
  ]);
  assert.deepEqual(parentRequests, ["root", "accounts/org"]);
});

test("accepts legacy location names while rejecting unrecognized names", async (t) => {
  let legacy = true;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "mybusinessaccountmanagement.googleapis.com") {
      return Response.json({ accounts: [{ name: "accounts/1" }] });
    }
    return Response.json({
      locations: [{ name: legacy ? "accounts/1/locations/legacy" : "unexpected/legacy", title: "Legacy" }],
    });
  });

  assert.deepEqual(await fetchGoogleBusinessLocations("token"), [
    { accountName: "accounts/1", locationId: "legacy", locationName: "Legacy" },
  ]);

  legacy = false;
  await assert.rejects(
    fetchGoogleBusinessLocations("token"),
    /unrecognized location name/,
  );
});
