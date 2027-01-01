import Capacitor
import EventKit
import EventKitUI
import Foundation

/**
 * The parts of the phone the web view can't reach by itself.
 *
 * JS name "HikingDevice" (see src/lib/device.ts):
 *   addEvent({ title, start, end, allDay, location, notes })
 *     Opens the system "new event" screen, filled in. Times are ms since 1970;
 *     for an all-day event, midnight UTC of the first day and of the day after
 *     the last.
 * The other methods there are Android's only (DevicePlugin.java).
 */
@objc(DevicePlugin)
public class DevicePlugin: CAPPlugin, CAPBridgedPlugin, EKEventEditViewDelegate {
    public let identifier = "DevicePlugin"
    public let jsName = "HikingDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "addEvent", returnType: CAPPluginReturnPromise)
    ]

    private let store = EKEventStore()

    @objc func addEvent(_ call: CAPPluginCall) {
        guard let start = call.getDouble("start"), let end = call.getDouble("end") else {
            call.reject("This event has no date.")
            return
        }
        let show = { [weak self] in
            DispatchQueue.main.async { self?.present(call, start: start / 1000, end: end / 1000) }
        }
        // From iOS 17 the editor runs outside the app and needs no permission.
        if #available(iOS 17.0, *) {
            show()
        } else {
            store.requestAccess(to: .event) { granted, _ in
                if granted {
                    show()
                } else {
                    call.reject("Allow calendar access in Settings to add events.")
                }
            }
        }
    }

    private func present(_ call: CAPPluginCall, start: Double, end: Double) {
        guard let controller = bridge?.viewController, controller.presentedViewController == nil else {
            call.reject("Couldn't open your calendar.")
            return
        }
        let event = EKEvent(eventStore: store)
        event.title = call.getString("title") ?? ""
        event.location = call.getString("location")
        event.notes = call.getString("notes")
        if call.getBool("allDay") ?? false {
            // The same calendar days in the phone's time zone; the end day is inclusive here.
            event.isAllDay = true
            event.startDate = localDay(Date(timeIntervalSince1970: start))
            event.endDate = localDay(Date(timeIntervalSince1970: end - 86_400))
        } else {
            event.startDate = Date(timeIntervalSince1970: start)
            event.endDate = Date(timeIntervalSince1970: end)
        }
        let editor = EKEventEditViewController()
        editor.eventStore = store
        editor.event = event
        editor.editViewDelegate = self
        controller.present(editor, animated: true) { call.resolve() }
    }

    private func localDay(_ utcMidnight: Date) -> Date {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let day = utc.dateComponents([.year, .month, .day], from: utcMidnight)
        return Calendar(identifier: .gregorian).date(from: day) ?? utcMidnight
    }

    public func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true)
    }
}
