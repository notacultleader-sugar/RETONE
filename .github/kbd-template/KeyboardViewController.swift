// Bare keyboard, same as Xcode's template: one "next keyboard" button. Used only to test iOS sizing.
import UIKit

class KeyboardViewController: UIInputViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let b = UIButton(type: .system)
    b.setTitle("Next Keyboard", for: [])
    b.translatesAutoresizingMaskIntoConstraints = false
    b.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
    view.addSubview(b)
    b.leftAnchor.constraint(equalTo: view.leftAnchor).isActive = true
    b.bottomAnchor.constraint(equalTo: view.bottomAnchor).isActive = true
  }
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NSLog("KBDDIAG viewDidAppear bounds=%@", "\(view.bounds)")
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { NSLog("KBDDIAG didAppear+2s bounds=%@", "\(self.view.bounds)") }
  }
}
