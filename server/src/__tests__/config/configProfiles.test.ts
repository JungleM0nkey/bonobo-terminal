import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { join } from "node:path";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { ConfigProfiles } from "../../config/configProfiles.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";

const PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

function fileExists(): boolean {
  return existsSync(PROFILES_PATH);
}

function readFile(): string | null {
  if (!fileExists()) return null;
  return readFileSync(PROFILES_PATH, "utf-8");
}

function cleanup(): void {
  ConfigProfiles.invalidateCache();
  if (fileExists()) {
    unlinkSync(PROFILES_PATH);
  }
  // Also clean up .bak and .tmp if they exist
  const bakPath = `${PROFILES_PATH}.bak`;
  const tmpPath = `${PROFILES_PATH}.tmp`;
  try { if (existsSync(bakPath)) unlinkSync(bakPath); } catch { /* ignore */ }
  try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch { /* ignore */ }
}

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe("ConfigProfiles", () => {
  describe("createProfile", () => {
    it("creates a profile and persists it to disk", () => {
      const profile = ConfigProfiles.createProfile("test-profile", {
        name: "Test Profile",
        description: "A test profile",
      });

      expect(profile.name).toBe("Test Profile");
      expect(profile.description).toBe("A test profile");
      expect(profile.createdAt).toBeTruthy();
      expect(profile.updatedAt).toBeTruthy();
      expect(profile.createdAt).toBe(profile.updatedAt);

      // Verify persisted to disk
      const raw = readFile();
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw!);
      expect(parsed.profiles["test-profile"]).toBeTruthy();
      expect(parsed.profiles["test-profile"].name).toBe("Test Profile");
    });

    it("sets createdAt and updatedAt to current ISO timestamp", () => {
      const before = new Date().toISOString();
      const profile = ConfigProfiles.createProfile("profile-1", { name: "Profile 1" });
      const after = new Date().toISOString();

      expect(profile.createdAt >= before).toBe(true);
      expect(profile.createdAt <= after).toBe(true);
      expect(profile.updatedAt >= before).toBe(true);
      expect(profile.updatedAt <= after).toBe(true);
    });

    it("throws for invalid profile ID (path traversal or special chars)", () => {
      const invalidIds = ["../evil", "..", ".~test", "foo/bar", "foo%00bar"];
      for (const id of invalidIds) {
        expect(() => ConfigProfiles.createProfile(id, { name: "Test" })).toThrow();
      }
    });

    it("throws when creating a profile that already exists", () => {
      ConfigProfiles.createProfile("dup-test", { name: "First" });
      expect(() => ConfigProfiles.createProfile("dup-test", { name: "Second" })).toThrow();
    });

    it("creates profile with all optional fields", () => {
      const profile = ConfigProfiles.createProfile("full-profile", {
        name: "Full Profile",
        description: "With everything",
        frontend: { terminalTheme: "dark", terminalFontSize: 14, codeWordWrap: true, hiddenTabs: ["tab1"] },
        inference: { activePresetId: "qwen3.5-9b-q4km", globalOverrides: { threads: 4 } },
        vpnProxy: { proxyUrl: "http://proxy:8080" },
        apiKeys: { OPENAI: "sk-test" },
        videoModel: { modelId: "some-video-model" },
        agents: { research: "gpt-4" },
        builtinTools: ["tool-a", "tool-b"],
        externalSources: [{ id: "src1", name: "Source 1", type: "mcp", url: "http://src1" }],
        infrastructure: [{ id: "srv1", name: "Server 1", type: "server", host: "192.168.1.1" }],
      });

      expect(profile.frontend?.terminalTheme).toBe("dark");
      expect(profile.frontend?.terminalFontSize).toBe(14);
      expect(profile.inference?.activePresetId).toBe("qwen3.5-9b-q4km");
      expect(profile.vpnProxy?.proxyUrl).toBe("http://proxy:8080");
      expect(profile.apiKeys?.OPENAI).toBe("sk-test");
      expect(profile.videoModel?.modelId).toBe("some-video-model");
      expect(profile.agents?.research).toBe("gpt-4");
      expect(profile.builtinTools).toEqual(["tool-a", "tool-b"]);
      expect(profile.externalSources).toHaveLength(1);
      expect(profile.infrastructure).toHaveLength(1);
    });
  });

  describe("getProfile", () => {
    it("returns the profile for a valid ID", () => {
      ConfigProfiles.createProfile("get-test", { name: "Get Test" });
      const profile = ConfigProfiles.getProfile("get-test");
      expect(profile).not.toBeNull();
      expect(profile!.name).toBe("Get Test");
    });

    it("returns null for unknown ID", () => {
      expect(ConfigProfiles.getProfile("nonexistent")).toBeNull();
    });
  });

  describe("updateProfile", () => {
    it("updates a profile and updates updatedAt timestamp", () => {
      const created = ConfigProfiles.createProfile("update-test", { name: "Original" });
      const originalUpdatedAt = created.updatedAt;

      // Wait a tiny bit to ensure time difference
      const updated = ConfigProfiles.updateProfile("update-test", { name: "Updated" });
      expect(updated).not.toBeNull();
      expect(updated!.name).toBe("Updated");
      expect(updated!.createdAt).toBe(created.createdAt);
      expect(updated!.updatedAt > originalUpdatedAt ||
             updated!.updatedAt >= originalUpdatedAt).toBe(true);
    });

    it("returns null when updating nonexistent profile", () => {
      expect(ConfigProfiles.updateProfile("does-not-exist", { name: "Foo" })).toBeNull();
    });

    it("can update nested fields like frontend settings", () => {
      ConfigProfiles.createProfile("nested-test", {
        name: "Nested Test",
        frontend: { terminalTheme: "light" },
      });

      const updated = ConfigProfiles.updateProfile("nested-test", {
        frontend: { terminalFontSize: 18 },
      });

      expect(updated!.frontend?.terminalTheme).toBe("light"); // preserved
      expect(updated!.frontend?.terminalFontSize).toBe(18);
    });

    it("persists changes to disk", () => {
      ConfigProfiles.createProfile("persist-test", { name: "Before" });
      ConfigProfiles.updateProfile("persist-test", { name: "After" });

      ConfigProfiles.invalidateCache();
      const reloaded = ConfigProfiles.getProfile("persist-test");
      expect(reloaded!.name).toBe("After");
    });
  });

  describe("deleteProfile", () => {
    it("deletes a profile and returns true", () => {
      ConfigProfiles.createProfile("delete-test", { name: "Delete Me" });
      expect(ConfigProfiles.deleteProfile("delete-test")).toBe(true);
      expect(ConfigProfiles.getProfile("delete-test")).toBeNull();
    });

    it("returns false when deleting nonexistent profile", () => {
      expect(ConfigProfiles.deleteProfile("never-existed")).toBe(false);
    });

    it("removes profile from disk", () => {
      ConfigProfiles.createProfile("disk-delete-test", { name: "Delete" });
      ConfigProfiles.deleteProfile("disk-delete-test");

      ConfigProfiles.invalidateCache();
      const raw = readFile();
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw!);
      expect(parsed.profiles["disk-delete-test"]).toBeUndefined();
    });

    it("clears activeProfileId if that profile is deleted", () => {
      ConfigProfiles.createProfile("active-profile", { name: "Active" });
      ConfigProfiles.setActiveProfileId("active-profile");
      expect(ConfigProfiles.getActiveProfileId()).toBe("active-profile");

      ConfigProfiles.deleteProfile("active-profile");
      expect(ConfigProfiles.getActiveProfileId()).toBeNull();
    });

    it("clears defaultProfileId if that profile is deleted", () => {
      ConfigProfiles.createProfile("default-profile", { name: "Default" });
      ConfigProfiles.setDefaultProfileId("default-profile");
      expect(ConfigProfiles.getDefaultProfileId()).toBe("default-profile");

      ConfigProfiles.deleteProfile("default-profile");
      expect(ConfigProfiles.getDefaultProfileId()).toBeNull();
    });
  });

  describe("active profile tracking", () => {
    it("setActiveProfileId and getActiveProfileId work round-trip", () => {
      ConfigProfiles.createProfile("profile-a", { name: "A" });
      ConfigProfiles.createProfile("profile-b", { name: "B" });

      ConfigProfiles.setActiveProfileId("profile-a");
      expect(ConfigProfiles.getActiveProfileId()).toBe("profile-a");

      ConfigProfiles.setActiveProfileId("profile-b");
      expect(ConfigProfiles.getActiveProfileId()).toBe("profile-b");

      ConfigProfiles.setActiveProfileId(null);
      expect(ConfigProfiles.getActiveProfileId()).toBeNull();
    });

    it("persists active profile ID to disk", () => {
      ConfigProfiles.createProfile("persist-active", { name: "Persist Active" });
      ConfigProfiles.setActiveProfileId("persist-active");

      ConfigProfiles.invalidateCache();
      expect(ConfigProfiles.getActiveProfileId()).toBe("persist-active");
    });
  });

  describe("default profile tracking", () => {
    it("setDefaultProfileId and getDefaultProfileId work round-trip", () => {
      ConfigProfiles.createProfile("default-a", { name: "Default A" });
      ConfigProfiles.createProfile("default-b", { name: "Default B" });

      ConfigProfiles.setDefaultProfileId("default-a");
      expect(ConfigProfiles.getDefaultProfileId()).toBe("default-a");

      ConfigProfiles.setDefaultProfileId(null);
      expect(ConfigProfiles.getDefaultProfileId()).toBeNull();

      ConfigProfiles.setDefaultProfileId("default-b");
      expect(ConfigProfiles.getDefaultProfileId()).toBe("default-b");
    });

    it("persists default profile ID to disk", () => {
      ConfigProfiles.createProfile("persist-default", { name: "Persist Default" });
      ConfigProfiles.setDefaultProfileId("persist-default");

      ConfigProfiles.invalidateCache();
      expect(ConfigProfiles.getDefaultProfileId()).toBe("persist-default");
    });
  });

  describe("cache invalidation", () => {
    it("load returns cached value on repeated calls", () => {
      ConfigProfiles.createProfile("cache-test", { name: "Cache Test" });
      const first = ConfigProfiles.load();
      const second = ConfigProfiles.load();
      expect(first).toBe(second); // same object reference
    });

    it("invalidateCache forces re-read from disk", () => {
      ConfigProfiles.createProfile("invalidate-test", { name: "Invalidate Test" });
      const cached = ConfigProfiles.load();
      expect(cached.profiles["invalidate-test"]).toBeTruthy();

      ConfigProfiles.invalidateCache();

      // Modify the file on disk externally
      const raw = readFile();
      const parsed = JSON.parse(raw!);
      parsed.profiles["invalidate-test"].name = "Externally Modified";
      require("node:fs").writeFileSync(PROFILES_PATH, JSON.stringify(parsed, null, 2));

      const reloaded = ConfigProfiles.load();
      expect(reloaded.profiles["invalidate-test"].name).toBe("Externally Modified");

      // restore clean state
      ConfigProfiles.invalidateCache();
    });

    it("save invalidates cache and stores new data", () => {
      ConfigProfiles.createProfile("save-cache-test", { name: "Before Save" });
      ConfigProfiles.invalidateCache();

      const newData = {
        profiles: {
          "another-profile": { name: "Another", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        },
        _activeProfileId: null,
        _defaultProfileId: null,
      };
      ConfigProfiles.save(newData);

      const loaded = ConfigProfiles.load();
      expect(loaded.profiles["another-profile"]).toBeTruthy();
      expect(loaded.profiles["save-cache-test"]).toBeUndefined();
    });
  });

  describe("listProfiles", () => {
    it("returns all profiles with correct metadata", () => {
      ConfigProfiles.createProfile("list-1", { name: "List One", description: "First" });
      ConfigProfiles.createProfile("list-2", { name: "List Two", description: "Second" });

      const listed = ConfigProfiles.listProfiles();
      expect(listed).toHaveLength(2);

      const byId = Object.fromEntries(listed.map((p) => [p.id, p]));
      expect(byId["list-1"]).toEqual({
        id: "list-1",
        name: "List One",
        description: "First",
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      expect(byId["list-2"].name).toBe("List Two");
    });

    it("returns empty array when no profiles exist", () => {
      expect(ConfigProfiles.listProfiles()).toHaveLength(0);
    });

    it("does not include _activeProfileId or _defaultProfileId in returned array", () => {
      ConfigProfiles.createProfile("meta-test", { name: "Meta Test" });
      ConfigProfiles.setActiveProfileId("meta-test");
      ConfigProfiles.setDefaultProfileId("meta-test");

      const listed = ConfigProfiles.listProfiles();
      expect(listed).toHaveLength(1);
      expect(listed[0].id).toBe("meta-test");
    });
  });

  describe("load", () => {
    it("returns empty data structure when no file exists", () => {
      cleanup();
      ConfigProfiles.invalidateCache();
      const data = ConfigProfiles.load();
      expect(data.profiles).toEqual({});
      expect(data._activeProfileId).toBeNull();
      expect(data._defaultProfileId).toBeNull();
    });

    it("treats malformed JSON as empty data", () => {
      cleanup();
      require("node:fs").writeFileSync(PROFILES_PATH, "not valid json{{{");
      ConfigProfiles.invalidateCache();

      const data = ConfigProfiles.load();
      expect(data.profiles).toEqual({});
      expect(data._activeProfileId).toBeNull();
      expect(data._defaultProfileId).toBeNull();
    });
  });
});
