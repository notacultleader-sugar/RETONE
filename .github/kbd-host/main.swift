// Tiny test host for the Saytwice keyboard in the simulator: one text box that is always focused.
import UIKit

/// Text box that asks iOS to use the Saytwice keyboard instead of the system one.
final class KbdTextView: UITextView {
  override var textInputMode: UITextInputMode? {
    let modes = UITextInputMode.activeInputModes
    NSLog("KBDDIAG host modes: %@", modes.map { String(describing: $0.value(forKey: "identifier") ?? "?") }.joined(separator: ", "))
    return modes.first { String(describing: $0.value(forKey: "identifier") ?? "").contains("saytwice") } ?? super.textInputMode
  }
}

final class VC: UIViewController {
  let field = KbdTextView()
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemGray5
    field.frame = CGRect(x: 20, y: 120, width: 340, height: 80)
    field.backgroundColor = .white
    field.text = "hello"
    view.addSubview(field)
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self?.field.becomeFirstResponder() }
    }
  }
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    field.becomeFirstResponder()
  }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = VC()
    window?.makeKeyAndVisible()
    return true
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
