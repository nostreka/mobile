const fs = require("node:fs");
const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");

const name = "NostrekaNotifications";

module.exports = function withNotificationService(config, { bundleId, group }) {
  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const destination = path.join(mod.modRequest.platformProjectRoot, name);
    fs.cpSync(path.join(__dirname, "notifications"), destination, { recursive: true });
    fs.copyFileSync(
      path.join(__dirname, "../modules/nostreka-crypto/ios/NotificationBox.swift"),
      path.join(destination, "NotificationBox.swift"),
    );

    let target = project.pbxTargetByName(name);
    if (!target) {
      // xcode skips the app dependency when these sections are missing from a single-target project.
      const objects = project.hash.project.objects;
      objects.PBXContainerItemProxy ??= {};
      objects.PBXTargetDependency ??= {};
      const added = project.addTarget(name, "app_extension", name, bundleId);
      target = added.pbxNativeTarget;
      const files = project.addPbxGroup([], name, name);
      project.addToPbxGroup(files.uuid, project.getFirstProject().firstProject.mainGroup);
      project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", added.uuid);
      project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", added.uuid);
      project.addSourceFile("NotificationBox.swift", { target: added.uuid }, files.uuid);
      project.addSourceFile("NotificationService.swift", { target: added.uuid }, files.uuid);
      project.addResourceFile("Tet.png", { target: added.uuid }, files.uuid);
    }
    const list = project.pbxXCConfigurationList()[target.buildConfigurationList];
    for (const { value } of list.buildConfigurations) {
      Object.assign(project.pbxXCBuildConfigurationSection()[value].buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_ENTITLEMENTS: `${name}/Notifications.entitlements`,
        CURRENT_PROJECT_VERSION: config.ios.buildNumber ?? "1",
        DEVELOPMENT_TEAM: config.ios.appleTeamId,
        INFOPLIST_FILE: `${name}/Info.plist`,
        IPHONEOS_DEPLOYMENT_TARGET: "18.0",
        MARKETING_VERSION: config.version,
        NOTIFICATION_ACCESS_GROUP: `"${group}"`,
        PRODUCT_BUNDLE_IDENTIFIER: `"${bundleId}"`,
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: '"1,2"',
      });
    }
    return mod;
  });
};
