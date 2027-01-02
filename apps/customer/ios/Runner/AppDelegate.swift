import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let notices = Notices()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // Before Firebase's plugin is registered: it then hands each notice on to this delegate.
    UNUserNotificationCenter.current().delegate = notices
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    notices.listen(on: engineBridge.applicationRegistrar.messenger())
  }
}

/// Notices on this iPhone (docs/production/PUSH.md), the same channel as MainActivity.kt on Android.
///
/// A push that arrives while the app is in front waits here for the app's answer: "show" presents it, and without an
/// answer it stays quiet, as for the conversation already on the screen. It is the push itself that is shown, so a
/// tap reaches Dart the usual way.
private final class Notices: NSObject, UNUserNotificationCenterDelegate {
  private static let patience: TimeInterval = 2
  private var waiting: [String: (UNNotificationPresentationOptions) -> Void] = [:]

  func listen(on messenger: FlutterBinaryMessenger) {
    FlutterMethodChannel(name: "tayarak/notices", binaryMessenger: messenger)
      .setMethodCallHandler { [weak self] call, result in
        switch call.method {
        case "enabled":
          UNUserNotificationCenter.current().getNotificationSettings { settings in
            DispatchQueue.main.async { result(settings.authorizationStatus != .denied) }
          }
        case "openSettings":
          self?.openSettings()
          result(nil)
        case "show":
          let id = (call.arguments as? [String: Any])?["messageId"] as? String
          self?.answer(id ?? "", with: [.banner, .list, .sound])
          result(nil)
        default:
          result(FlutterMethodNotImplemented)
        }
      }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    guard let id = notification.request.content.userInfo["gcm.message_id"] as? String else {
      return completionHandler([])
    }
    answer(id, with: [])  // The same push again: the first one must still get its answer.
    waiting[id] = completionHandler
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.patience) { [weak self] in
      self?.answer(id, with: [])
    }
  }

  private func answer(_ id: String, with options: UNNotificationPresentationOptions) {
    waiting.removeValue(forKey: id)?(options)
  }

  private func openSettings() {
    let address: String
    if #available(iOS 16.0, *) {
      address = UIApplication.openNotificationSettingsURLString
    } else {
      address = UIApplication.openSettingsURLString
    }
    if let url = URL(string: address) { UIApplication.shared.open(url) }
  }
}
