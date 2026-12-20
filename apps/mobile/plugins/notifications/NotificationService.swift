import Foundation
import Intents
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  private let lock = NSLock()
  private var handler: ((UNNotificationContent) -> Void)?
  private var fallback: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    let info = request.content.userInfo
    guard let message = try? NotificationMessage.open(info, identifier: request.identifier),
          let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    content.title = String(message.title.prefix(120))
    content.body = String(message.body.prefix(500))
    guard message.sender == "tet", let url = Bundle.main.url(forResource: "Tet", withExtension: "png"),
          let data = try? Data(contentsOf: url) else {
      contentHandler(content)
      return
    }

    let image = INImage(imageData: data)
    let sender = INPerson(
      personHandle: INPersonHandle(value: "tet", type: .unknown), nameComponents: nil,
      displayName: "Tet", image: image, contactIdentifier: nil, customIdentifier: "tet"
    )
    let intent = INSendMessageIntent(
      recipients: nil, outgoingMessageType: .outgoingMessageText, content: content.body,
      speakableGroupName: nil, conversationIdentifier: content.threadIdentifier,
      serviceName: nil, sender: sender, attachments: nil
    )
    intent.setImage(image, forParameterNamed: \.sender)
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    lock.withLock {
      handler = contentHandler
      fallback = content
    }
    interaction.donate { _ in
      self.finish(try? content.updating(from: intent))
    }
  }

  override func serviceExtensionTimeWillExpire() { finish(nil) }

  private func finish(_ updated: UNNotificationContent?) {
    let result = lock.withLock {
      defer { handler = nil; fallback = nil }
      return (handler, updated ?? fallback)
    }
    if let content = result.1 { result.0?(content) }
  }
}
