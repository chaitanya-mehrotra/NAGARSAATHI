import { useCallback, useSyncExternalStore } from "react";

export type Lang = "en" | "kn";

const en = {
  "app.name": "NagarSaathi",
  loading: "Loading…",
  retry: "Try again",
  back: "Back",
  cancel: "Cancel",
  save: "Save",
  remove: "Remove",
  offline: "Can't reach the server. Check your internet or the server address.",
  error: "Something went wrong. Try again.",

  "tab.report": "Report",
  "tab.mine": "My complaints",
  "tab.nearby": "Nearby",
  "tab.profile": "Profile",
  "tab.tasks": "Tasks",
  "tab.done": "Completed",

  "login.tagline": "Report civic problems and follow them until they're fixed.",
  "login.phone": "Mobile number",
  "login.sendCode": "Send code",
  "login.sending": "Sending…",
  "login.code": "6-digit code",
  "login.verify": "Verify and sign in",
  "login.verifying": "Verifying…",
  "login.codeSent": "We sent a code to {phone}",
  "login.changeNumber": "Change number",
  "login.workerNote": "Field workers: sign in with the mobile number your office registered.",
  "login.demo": "Demo accounts",
  "login.demoCitizen": "Demo citizen",
  "login.demoWorker": "Demo field worker",
  "login.demoWorkers": "Specialized field workers (7)",
  "login.server": "Server address",
  "login.serverHint": "For testing on a phone. Leave empty to use the default.",
  "login.phoneUnavailable": "Phone sign-in isn't set up on this server yet.",
  "login.staffOnly": "Office staff use the web dashboard.",
  "phone.invalid": "Enter a valid 10-digit mobile number.",
  "phone.badCode": "That code isn't right. Check it and try again.",
  "phone.expired": "That code has expired. Send a new one.",
  "phone.rateLimit": "Too many attempts. Wait a minute and try again.",
  "phone.failed": "Couldn't send the code. Try again.",

  "cat.pothole": "Pothole",
  "cat.waterlogging": "Waterlogging",
  "cat.both": "Pothole with water",
  "cat.garbage_accumulation": "Garbage",
  "cat.streetlight_failure": "Streetlight",
  "cat.sewage_overflow": "Sewage overflow",
  "cat.electric_pole_fallen": "Fallen pole / live wire",
  "cat.other_civic_issue": "Other problem",

  "report.title": "Report a problem",
  "report.what": "What's the problem?",
  "report.photo": "Photo",
  "report.takePhoto": "Take photo",
  "report.gallery": "Gallery",
  "report.checking": "Checking photo…",
  "report.photoOk": "Photo ready",
  "report.aiBlocked": "This photo looks AI-generated. Take a real photo of the problem.",
  "report.photoType": "Use a JPEG or PNG photo.",
  "report.where": "Where is it?",
  "report.useGps": "Use my location",
  "report.locating": "Finding you…",
  "report.dragPin": "Tap the map or drag the pin to the exact spot.",
  "report.landmark": "Landmark (optional)",
  "report.landmarkPh": "e.g. Near Silk Board bus stop",
  "report.describe": "Describe it",
  "report.describePh": "What's wrong, and how bad is it?",
  "report.submit": "Submit complaint",
  "report.submitting": "Submitting…",
  "report.done": "Complaint submitted",
  "report.ref": "Reference {ref}",
  "report.doneNote": "We'll check the photo and location. Follow progress in My complaints.",
  "report.another": "Report another",
  "report.viewMine": "See my complaints",
  "report.needCategory": "Choose what the problem is.",
  "report.needPhoto": "Add a photo of the problem.",
  "report.needPin": "Set the location on the map.",
  "report.needDesc": "Describe the problem in at least 5 characters.",
  "report.photoExpired": "The photo upload expired. Add it again.",
  "report.locationDenied": "Couldn't get your location. Tap the map instead.",

  "status.awaiting_review": "Being checked",
  "status.open": "Accepted",
  "status.in_progress": "Work in progress",
  "status.resolved": "Resolved",
  "status.out_of_scope": "Outside service area",
  "status.rejected": "Not accepted",
  "status.assigned": "To start",
  "status.resolution_pending": "Awaiting check",
  "status.reopened": "Reopened",

  "mine.empty": "You haven't reported anything yet.",
  "mine.reportFirst": "Report a problem",
  "detail.progress": "Progress",
  "detail.noTimeline": "No updates yet.",
  "detail.reported": "Reported {when}",
  "detail.others": "{n} others reported this too",
  "detail.othersOne": "1 other person reported this too",
  "detail.upvotes": "{n} upvotes",
  "detail.assignedTo": "Assigned to {name}",
  "detail.afterPhotos": "After-fix photos from field crew",
  "detail.noAfterPhotos": "No after-fix photos uploaded yet.",
  "detail.reviews": "Citizen reviews",
  "detail.avgRating": "{avg} / 5 ({count})",
  "detail.noReviews": "No citizen reviews yet.",
  "detail.rateTitle": "Rate this repair",
  "detail.updateReview": "Update your review",
  "detail.satisfied": "Are you satisfied with the repair?",
  "detail.satisfiedYes": "Yes, fixed properly",
  "detail.satisfiedNo": "No, needs more work",
  "detail.commentPh": "Share how the fix looks on the ground…",
  "detail.submitReview": "Submit review",
  "detail.reviewSaved": "Thank you! Your review has been saved.",
  "detail.satisfiedBadge": "Satisfied",
  "detail.unsatisfiedBadge": "Not satisfied",
  "detail.distanceNear": "Captured {m} m from issue pin",
  "detail.distanceFar": "Warning: captured {m} m from issue pin",

  "nearby.title": "Problems near you",
  "nearby.radius": "Within {km} km",
  "nearby.locate": "Show problems near me",
  "nearby.empty": "No problems reported near you.",
  "nearby.upvote": "Me too",
  "nearby.upvoted": "You upvoted",
  "nearby.denied": "Allow location access to see problems near you.",

  "profile.reputation": "Reputation",
  "profile.points": "{n} points",
  "tier.good": "Trusted reporter",
  "tier.watch": "Under watch",
  "tier.low": "Low trust",
  "profile.language": "Language",
  "profile.signOut": "Sign out",
  "profile.server": "Server",
  "profile.default": "Default",

  "tasks.title": "My tasks",
  "tasks.empty": "No tasks assigned to you right now.",
  "tasks.due": "Due {when}",
  "tasks.overdue": "Overdue",
  "tasks.reports": "{n} reports",
  "done.title": "Completed work",
  "done.empty": "Tasks appear here after the office verifies your work.",

  "task.location": "Location",
  "task.directions": "Directions",
  "task.away": "{d} away",
  "task.summary": "Issue summary",
  "task.reportsTitle": "Citizen reports ({n})",
  "task.history": "History",
  "task.start": "Start work",
  "task.blocked": "Report a problem",
  "task.complete": "Mark as completed",
  "task.awaiting": "Sent for verification. The office will check your photos.",
  "task.resolvedNote": "Verified and closed.",
  "task.blockedPrompt": "What is stopping the work?",
  "task.blockedPh": "e.g. Road closed, need material",
  "task.blockedSend": "Send to office",
  "task.blockedSent": "Sent to the office",
  "task.startedNote": "Work started on site",
  "task.priority": "Priority",
  "task.team": "Team: {team}",
  "task.changed": "This task was updated. Showing the latest.",
  "task.sentBack": "The office sent this back: {reason}",
  "task.noPhotos": "No photo",

  "complete.title": "Complete task",
  "complete.checklist": "Checklist",
  "complete.required": "Required",
  "complete.photos": "Completion photos",
  "complete.photoHint": "Add 1 to 3 photos that clearly show the finished work.",
  "complete.notes": "Notes",
  "complete.notesPh": "What did you do?",
  "complete.location": "Your location",
  "complete.locating": "Getting your location…",
  "complete.locationOk": "Location recorded (±{m} m)",
  "complete.locationFar": "You are {d} from the issue. The office will see this.",
  "complete.locationFail": "Couldn't get your location. You can still submit.",
  "complete.retryLocation": "Try again",
  "complete.submit": "Submit for verification",
  "complete.submitting": "Submitting…",
  "complete.needChecklist": "Tick all the required items.",
  "complete.needPhoto": "Add at least one photo.",
  "complete.needNotes": "Write a short note (at least 5 characters).",
  "complete.uploading": "Uploading…",
  "complete.done": "Submitted for verification",

  "wp.areas": "Areas",
  "wp.allAreas": "All areas",
  "wp.work": "Your work",
  "wp.toStart": "To start",
  "wp.inProgress": "In progress",
  "wp.awaiting": "Awaiting check",
  "wp.completed": "Completed",
  "wp.completed30": "Last 30 days",
  "wp.sentBack": "Sent back",
  "wp.turnaround": "Average time to fix",
  "wp.hours": "{n} h",
  "wp.joined": "Joined {date}",
  "wp.role": "Field worker",
  "ev.report_submitted": "Complaint submitted",
  "ev.photo_checked": "Photo checked",
  "ev.photo_reviewed": "Photo reviewed by the office",
  "ev.review_report": "Reviewed by the office",
  "ev.status_override": "Status updated",
  "ev.status_changed": "Status updated",
  "ev.created": "Accepted as an issue",
  "ev.assigned": "Assigned to a field worker",
  "ev.unassigned": "Unassigned",
  "ev.start": "Work started",
  "ev.blocked": "Problem reported",
  "ev.submit_repair": "Repair done, awaiting check",
  "ev.verify": "Repair verified",
  "ev.reject": "Sent back for more work",
  "ev.reopen": "Reopened",
  "ev.archive": "Closed",
};

export type StringKey = keyof typeof en;

const kn: Record<StringKey, string> = {
  "app.name": "ನಗರಸಾಥಿ",
  loading: "ಲೋಡ್ ಆಗುತ್ತಿದೆ…",
  retry: "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
  back: "ಹಿಂದೆ",
  cancel: "ರದ್ದುಮಾಡಿ",
  save: "ಉಳಿಸಿ",
  remove: "ತೆಗೆದುಹಾಕಿ",
  offline: "ಸರ್ವರ್ ತಲುಪಲು ಆಗುತ್ತಿಲ್ಲ. ಇಂಟರ್ನೆಟ್ ಅಥವಾ ಸರ್ವರ್ ವಿಳಾಸವನ್ನು ಪರಿಶೀಲಿಸಿ.",
  error: "ಏನೋ ತಪ್ಪಾಗಿದೆ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",

  "tab.report": "ದೂರು",
  "tab.mine": "ನನ್ನ ದೂರುಗಳು",
  "tab.nearby": "ಹತ್ತಿರ",
  "tab.profile": "ಪ್ರೊಫೈಲ್",
  "tab.tasks": "ಕೆಲಸಗಳು",
  "tab.done": "ಮುಗಿದವು",

  "login.tagline": "ನಾಗರಿಕ ಸಮಸ್ಯೆಗಳನ್ನು ವರದಿ ಮಾಡಿ, ಸರಿಯಾಗುವವರೆಗೆ ಗಮನಿಸಿ.",
  "login.phone": "ಮೊಬೈಲ್ ಸಂಖ್ಯೆ",
  "login.sendCode": "ಕೋಡ್ ಕಳುಹಿಸಿ",
  "login.sending": "ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ…",
  "login.code": "6 ಅಂಕಿಯ ಕೋಡ್",
  "login.verify": "ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಸೈನ್ ಇನ್ ಮಾಡಿ",
  "login.verifying": "ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…",
  "login.codeSent": "{phone} ಗೆ ಕೋಡ್ ಕಳುಹಿಸಿದ್ದೇವೆ",
  "login.changeNumber": "ಸಂಖ್ಯೆ ಬದಲಿಸಿ",
  "login.workerNote": "ಕ್ಷೇತ್ರ ಕಾರ್ಮಿಕರು: ಕಚೇರಿ ನೋಂದಾಯಿಸಿದ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯಿಂದ ಸೈನ್ ಇನ್ ಮಾಡಿ.",
  "login.demo": "ಡೆಮೊ ಖಾತೆಗಳು",
  "login.demoCitizen": "ಡೆಮೊ ನಾಗರಿಕ",
  "login.demoWorker": "ಡೆಮೊ ಕ್ಷೇತ್ರ ಕಾರ್ಮಿಕ",
  "login.demoWorkers": "ವಿಶೇಷ ಕ್ಷೇತ್ರ ಕಾರ್ಮಿಕರು (7)",
  "login.server": "ಸರ್ವರ್ ವಿಳಾಸ",
  "login.serverHint": "ಫೋನ್‌ನಲ್ಲಿ ಪರೀಕ್ಷೆಗಾಗಿ. ಡೀಫಾಲ್ಟ್ ಬಳಸಲು ಖಾಲಿ ಬಿಡಿ.",
  "login.phoneUnavailable": "ಈ ಸರ್ವರ್‌ನಲ್ಲಿ ಫೋನ್ ಸೈನ್ ಇನ್ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ.",
  "login.staffOnly": "ಕಚೇರಿ ಸಿಬ್ಬಂದಿ ವೆಬ್ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್ ಬಳಸುತ್ತಾರೆ.",
  "phone.invalid": "ಸರಿಯಾದ 10 ಅಂಕಿಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ನಮೂದಿಸಿ.",
  "phone.badCode": "ಕೋಡ್ ಸರಿಯಿಲ್ಲ. ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
  "phone.expired": "ಕೋಡ್ ಅವಧಿ ಮೀರಿದೆ. ಹೊಸದನ್ನು ಕಳುಹಿಸಿ.",
  "phone.rateLimit": "ಹಲವು ಪ್ರಯತ್ನಗಳು. ಒಂದು ನಿಮಿಷ ಕಾಯಿರಿ.",
  "phone.failed": "ಕೋಡ್ ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",

  "cat.pothole": "ರಸ್ತೆ ಗುಂಡಿ",
  "cat.waterlogging": "ನೀರು ನಿಲ್ಲುವಿಕೆ",
  "cat.both": "ನೀರು ತುಂಬಿದ ಗುಂಡಿ",
  "cat.garbage_accumulation": "ಕಸ",
  "cat.streetlight_failure": "ಬೀದಿ ದೀಪ",
  "cat.sewage_overflow": "ಒಳಚರಂಡಿ ಉಕ್ಕುವಿಕೆ",
  "cat.electric_pole_fallen": "ಬಿದ್ದ ಕಂಬ / ವಿದ್ಯುತ್ ತಂತಿ",
  "cat.other_civic_issue": "ಇತರೆ ಸಮಸ್ಯೆ",

  "report.title": "ಸಮಸ್ಯೆ ವರದಿ ಮಾಡಿ",
  "report.what": "ಸಮಸ್ಯೆ ಏನು?",
  "report.photo": "ಫೋಟೋ",
  "report.takePhoto": "ಫೋಟೋ ತೆಗೆಯಿರಿ",
  "report.gallery": "ಗ್ಯಾಲರಿ",
  "report.checking": "ಫೋಟೋ ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…",
  "report.photoOk": "ಫೋಟೋ ಸಿದ್ಧ",
  "report.aiBlocked": "ಈ ಫೋಟೋ AI ನಿರ್ಮಿತವಾಗಿ ಕಾಣುತ್ತದೆ. ಸಮಸ್ಯೆಯ ನಿಜವಾದ ಫೋಟೋ ತೆಗೆಯಿರಿ.",
  "report.photoType": "JPEG ಅಥವಾ PNG ಫೋಟೋ ಬಳಸಿ.",
  "report.where": "ಎಲ್ಲಿದೆ?",
  "report.useGps": "ನನ್ನ ಸ್ಥಳ ಬಳಸಿ",
  "report.locating": "ನಿಮ್ಮ ಸ್ಥಳ ಹುಡುಕಲಾಗುತ್ತಿದೆ…",
  "report.dragPin": "ನಿಖರ ಸ್ಥಳಕ್ಕೆ ನಕ್ಷೆಯನ್ನು ಟ್ಯಾಪ್ ಮಾಡಿ ಅಥವಾ ಪಿನ್ ಎಳೆಯಿರಿ.",
  "report.landmark": "ಹೆಗ್ಗುರುತು (ಐಚ್ಛಿಕ)",
  "report.landmarkPh": "ಉದಾ: ಸಿಲ್ಕ್ ಬೋರ್ಡ್ ಬಸ್ ನಿಲ್ದಾಣದ ಹತ್ತಿರ",
  "report.describe": "ವಿವರಿಸಿ",
  "report.describePh": "ಏನು ತಪ್ಪಾಗಿದೆ, ಎಷ್ಟು ಗಂಭೀರ?",
  "report.submit": "ದೂರು ಸಲ್ಲಿಸಿ",
  "report.submitting": "ಸಲ್ಲಿಸಲಾಗುತ್ತಿದೆ…",
  "report.done": "ದೂರು ಸಲ್ಲಿಸಲಾಗಿದೆ",
  "report.ref": "ಉಲ್ಲೇಖ {ref}",
  "report.doneNote": "ನಾವು ಫೋಟೋ ಮತ್ತು ಸ್ಥಳ ಪರಿಶೀಲಿಸುತ್ತೇವೆ. ಪ್ರಗತಿಯನ್ನು ನನ್ನ ದೂರುಗಳಲ್ಲಿ ನೋಡಿ.",
  "report.another": "ಇನ್ನೊಂದು ವರದಿ ಮಾಡಿ",
  "report.viewMine": "ನನ್ನ ದೂರುಗಳು ನೋಡಿ",
  "report.needCategory": "ಸಮಸ್ಯೆಯ ಪ್ರಕಾರ ಆಯ್ಕೆಮಾಡಿ.",
  "report.needPhoto": "ಸಮಸ್ಯೆಯ ಫೋಟೋ ಸೇರಿಸಿ.",
  "report.needPin": "ನಕ್ಷೆಯಲ್ಲಿ ಸ್ಥಳ ಗುರುತಿಸಿ.",
  "report.needDesc": "ಕನಿಷ್ಠ 5 ಅಕ್ಷರಗಳಲ್ಲಿ ಸಮಸ್ಯೆ ವಿವರಿಸಿ.",
  "report.photoExpired": "ಫೋಟೋ ಅಪ್‌ಲೋಡ್ ಅವಧಿ ಮೀರಿದೆ. ಮತ್ತೆ ಸೇರಿಸಿ.",
  "report.locationDenied": "ನಿಮ್ಮ ಸ್ಥಳ ಸಿಗಲಿಲ್ಲ. ನಕ್ಷೆಯನ್ನು ಟ್ಯಾಪ್ ಮಾಡಿ.",

  "status.awaiting_review": "ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ",
  "status.open": "ಸ್ವೀಕರಿಸಲಾಗಿದೆ",
  "status.in_progress": "ಕೆಲಸ ನಡೆಯುತ್ತಿದೆ",
  "status.resolved": "ಪರಿಹರಿಸಲಾಗಿದೆ",
  "status.out_of_scope": "ಸೇವಾ ವ್ಯಾಪ್ತಿಯ ಹೊರಗೆ",
  "status.rejected": "ಸ್ವೀಕರಿಸಲಾಗಿಲ್ಲ",
  "status.assigned": "ಆರಂಭಿಸಬೇಕು",
  "status.resolution_pending": "ಪರಿಶೀಲನೆಗೆ ಕಾಯುತ್ತಿದೆ",
  "status.reopened": "ಮತ್ತೆ ತೆರೆಯಲಾಗಿದೆ",

  "mine.empty": "ನೀವು ಇನ್ನೂ ಏನನ್ನೂ ವರದಿ ಮಾಡಿಲ್ಲ.",
  "mine.reportFirst": "ಸಮಸ್ಯೆ ವರದಿ ಮಾಡಿ",
  "detail.progress": "ಪ್ರಗತಿ",
  "detail.noTimeline": "ಇನ್ನೂ ಯಾವುದೇ ಅಪ್‌ಡೇಟ್ ಇಲ್ಲ.",
  "detail.reported": "ವರದಿ: {when}",
  "detail.others": "ಇನ್ನೂ {n} ಜನರು ಇದನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ",
  "detail.othersOne": "ಇನ್ನೊಬ್ಬರು ಇದನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ",
  "detail.upvotes": "{n} ಬೆಂಬಲ",
  "detail.assignedTo": "{name} ಅವರಿಗೆ ನಿಯೋಜಿಸಲಾಗಿದೆ",
  "detail.afterPhotos": "ಕ್ಷೇತ್ರ ತಂಡದಿಂದ ದುರಸ್ತಿ ನಂತರದ ಫೋಟೋಗಳು",
  "detail.noAfterPhotos": "ಇನ್ನೂ ಯಾವುದೇ ನಂತರದ ಫೋಟೋಗಳನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಲಾಗಿಲ್ಲ.",
  "detail.reviews": "ನಾಗರಿಕರ ವಿಮರ್ಶೆಗಳು",
  "detail.avgRating": "{avg} / 5 ({count})",
  "detail.noReviews": "ಇನ್ನೂ ಯಾವುದೇ ನಾಗರಿಕರ ವಿಮರ್ಶೆಗಳಿಲ್ಲ.",
  "detail.rateTitle": "ಈ ದುರಸ್ತಿಯನ್ನು ರೇಟ್ ಮಾಡಿ",
  "detail.updateReview": "ನಿಮ್ಮ ವಿಮರ್ಶೆಯನ್ನು ನವೀಕರಿಸಿ",
  "detail.satisfied": "ದುರಸ್ತಿಯಿಂದ ನೀವು ತೃಪ್ತರಾಗಿದ್ದೀರಾ?",
  "detail.satisfiedYes": "ಹೌದು, ಸರಿಯಾಗಿ ಸರಿಪಡಿಸಲಾಗಿದೆ",
  "detail.satisfiedNo": "ಇಲ್ಲ, ಇನ್ನೂ ಕೆಲಸ ಬಾಕಿ ಇದೆ",
  "detail.commentPh": "ಸ್ಥಳದಲ್ಲಿ ದುರಸ್ತಿ ಹೇಗಿದೆ ಎಂಬುದನ್ನು ಹಂಚಿಕೊಳ್ಳಿ…",
  "detail.submitReview": "ವಿಮರ್ಶೆ ಸಲ್ಲಿಸಿ",
  "detail.reviewSaved": "ಧನ್ಯವಾದಗಳು! ನಿಮ್ಮ ವಿಮರ್ಶೆಯನ್ನು ಉಳಿಸಲಾಗಿದೆ.",
  "detail.satisfiedBadge": "ತೃಪ್ತ",
  "detail.unsatisfiedBadge": "ಅತೃಪ್ತ",
  "detail.distanceNear": "ಸಮಸ್ಯೆ ಪಿನ್‌ನಿಂದ {m} ಮೀ ದೂರದಲ್ಲಿ ಸೆರೆಹಿಡಿಯಲಾಗಿದೆ",
  "detail.distanceFar": "ಎಚ್ಚರಿಕೆ: ಸಮಸ್ಯೆ ಪಿನ್‌ನಿಂದ {m} ಮೀ ದೂರದಲ್ಲಿ ಸೆರೆಹಿಡಿಯಲಾಗಿದೆ",

  "nearby.title": "ನಿಮ್ಮ ಹತ್ತಿರದ ಸಮಸ್ಯೆಗಳು",
  "nearby.radius": "{km} ಕಿ.ಮೀ ಒಳಗೆ",
  "nearby.locate": "ಹತ್ತಿರದ ಸಮಸ್ಯೆಗಳನ್ನು ತೋರಿಸಿ",
  "nearby.empty": "ನಿಮ್ಮ ಹತ್ತಿರ ಯಾವುದೇ ಸಮಸ್ಯೆ ವರದಿಯಾಗಿಲ್ಲ.",
  "nearby.upvote": "ನನಗೂ ಸಮಸ್ಯೆ",
  "nearby.upvoted": "ಬೆಂಬಲಿಸಿದ್ದೀರಿ",
  "nearby.denied": "ಹತ್ತಿರದ ಸಮಸ್ಯೆಗಳನ್ನು ನೋಡಲು ಸ್ಥಳ ಅನುಮತಿ ನೀಡಿ.",

  "profile.reputation": "ಖ್ಯಾತಿ",
  "profile.points": "{n} ಅಂಕಗಳು",
  "tier.good": "ವಿಶ್ವಾಸಾರ್ಹ ವರದಿಗಾರ",
  "tier.watch": "ಗಮನದಲ್ಲಿದೆ",
  "tier.low": "ಕಡಿಮೆ ವಿಶ್ವಾಸ",
  "profile.language": "ಭಾಷೆ",
  "profile.signOut": "ಸೈನ್ ಔಟ್",
  "profile.server": "ಸರ್ವರ್",
  "profile.default": "ಡೀಫಾಲ್ಟ್",

  "tasks.title": "ನನ್ನ ಕೆಲಸಗಳು",
  "tasks.empty": "ಈಗ ನಿಮಗೆ ಯಾವುದೇ ಕೆಲಸ ನಿಯೋಜಿಸಿಲ್ಲ.",
  "tasks.due": "ಗಡುವು {when}",
  "tasks.overdue": "ಗಡುವು ಮೀರಿದೆ",
  "tasks.reports": "{n} ವರದಿಗಳು",
  "done.title": "ಮುಗಿದ ಕೆಲಸ",
  "done.empty": "ಕಚೇರಿ ಪರಿಶೀಲಿಸಿದ ನಂತರ ಕೆಲಸಗಳು ಇಲ್ಲಿ ಕಾಣುತ್ತವೆ.",

  "task.location": "ಸ್ಥಳ",
  "task.directions": "ದಾರಿ",
  "task.away": "{d} ದೂರ",
  "task.summary": "ಸಮಸ್ಯೆಯ ಸಾರಾಂಶ",
  "task.reportsTitle": "ನಾಗರಿಕರ ವರದಿಗಳು ({n})",
  "task.history": "ಇತಿಹಾಸ",
  "task.start": "ಕೆಲಸ ಆರಂಭಿಸಿ",
  "task.blocked": "ಸಮಸ್ಯೆ ತಿಳಿಸಿ",
  "task.complete": "ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿ",
  "task.awaiting": "ಪರಿಶೀಲನೆಗೆ ಕಳುಹಿಸಲಾಗಿದೆ. ಕಚೇರಿ ನಿಮ್ಮ ಫೋಟೋಗಳನ್ನು ಪರಿಶೀಲಿಸುತ್ತದೆ.",
  "task.resolvedNote": "ಪರಿಶೀಲಿಸಿ ಮುಚ್ಚಲಾಗಿದೆ.",
  "task.blockedPrompt": "ಕೆಲಸಕ್ಕೆ ಏನು ಅಡ್ಡಿಯಾಗಿದೆ?",
  "task.blockedPh": "ಉದಾ: ರಸ್ತೆ ಮುಚ್ಚಲಾಗಿದೆ, ಸಾಮಗ್ರಿ ಬೇಕು",
  "task.blockedSend": "ಕಚೇರಿಗೆ ಕಳುಹಿಸಿ",
  "task.blockedSent": "ಕಚೇರಿಗೆ ಕಳುಹಿಸಲಾಗಿದೆ",
  "task.startedNote": "ಸ್ಥಳದಲ್ಲಿ ಕೆಲಸ ಆರಂಭವಾಗಿದೆ",
  "task.priority": "ಆದ್ಯತೆ",
  "task.team": "ತಂಡ: {team}",
  "task.changed": "ಈ ಕೆಲಸ ಬದಲಾಗಿದೆ. ಇತ್ತೀಚಿನದನ್ನು ತೋರಿಸಲಾಗುತ್ತಿದೆ.",
  "task.sentBack": "ಕಚೇರಿ ಇದನ್ನು ಹಿಂದಿರುಗಿಸಿದೆ: {reason}",
  "task.noPhotos": "ಫೋಟೋ ಇಲ್ಲ",

  "complete.title": "ಕೆಲಸ ಪೂರ್ಣಗೊಳಿಸಿ",
  "complete.checklist": "ಪರಿಶೀಲನಾ ಪಟ್ಟಿ",
  "complete.required": "ಕಡ್ಡಾಯ",
  "complete.photos": "ಪೂರ್ಣಗೊಂಡ ಕೆಲಸದ ಫೋಟೋಗಳು",
  "complete.photoHint": "ಮುಗಿದ ಕೆಲಸ ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣುವ 1 ರಿಂದ 3 ಫೋಟೋ ಸೇರಿಸಿ.",
  "complete.notes": "ಟಿಪ್ಪಣಿ",
  "complete.notesPh": "ನೀವು ಏನು ಮಾಡಿದಿರಿ?",
  "complete.location": "ನಿಮ್ಮ ಸ್ಥಳ",
  "complete.locating": "ನಿಮ್ಮ ಸ್ಥಳ ಪಡೆಯಲಾಗುತ್ತಿದೆ…",
  "complete.locationOk": "ಸ್ಥಳ ದಾಖಲಿಸಲಾಗಿದೆ (±{m} ಮೀ)",
  "complete.locationFar": "ನೀವು ಸಮಸ್ಯೆಯ ಸ್ಥಳದಿಂದ {d} ದೂರದಲ್ಲಿದ್ದೀರಿ. ಕಚೇರಿಗೆ ಇದು ಕಾಣುತ್ತದೆ.",
  "complete.locationFail": "ನಿಮ್ಮ ಸ್ಥಳ ಸಿಗಲಿಲ್ಲ. ಆದರೂ ಸಲ್ಲಿಸಬಹುದು.",
  "complete.retryLocation": "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
  "complete.submit": "ಪರಿಶೀಲನೆಗೆ ಸಲ್ಲಿಸಿ",
  "complete.submitting": "ಸಲ್ಲಿಸಲಾಗುತ್ತಿದೆ…",
  "complete.needChecklist": "ಎಲ್ಲಾ ಕಡ್ಡಾಯ ಅಂಶಗಳನ್ನು ಗುರುತಿಸಿ.",
  "complete.needPhoto": "ಕನಿಷ್ಠ ಒಂದು ಫೋಟೋ ಸೇರಿಸಿ.",
  "complete.needNotes": "ಚಿಕ್ಕ ಟಿಪ್ಪಣಿ ಬರೆಯಿರಿ (ಕನಿಷ್ಠ 5 ಅಕ್ಷರ).",
  "complete.uploading": "ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ…",
  "complete.done": "ಪರಿಶೀಲನೆಗೆ ಸಲ್ಲಿಸಲಾಗಿದೆ",

  "wp.areas": "ಪ್ರದೇಶಗಳು",
  "wp.allAreas": "ಎಲ್ಲಾ ಪ್ರದೇಶಗಳು",
  "wp.work": "ನಿಮ್ಮ ಕೆಲಸ",
  "wp.toStart": "ಆರಂಭಿಸಬೇಕು",
  "wp.inProgress": "ನಡೆಯುತ್ತಿದೆ",
  "wp.awaiting": "ಪರಿಶೀಲನೆಗೆ ಕಾಯುತ್ತಿದೆ",
  "wp.completed": "ಮುಗಿದವು",
  "wp.completed30": "ಕಳೆದ 30 ದಿನ",
  "wp.sentBack": "ಹಿಂದಿರುಗಿಸಿದವು",
  "wp.turnaround": "ಸರಾಸರಿ ದುರಸ್ತಿ ಸಮಯ",
  "wp.hours": "{n} ಗಂ",
  "wp.joined": "ಸೇರಿದ ದಿನಾಂಕ {date}",
  "wp.role": "ಕ್ಷೇತ್ರ ಕಾರ್ಮಿಕ",
  "ev.report_submitted": "ದೂರು ಸಲ್ಲಿಸಲಾಗಿದೆ",
  "ev.photo_checked": "ಫೋಟೋ ಪರಿಶೀಲಿಸಲಾಗಿದೆ",
  "ev.photo_reviewed": "ಕಚೇರಿ ಫೋಟೋ ಪರಿಶೀಲಿಸಿದೆ",
  "ev.review_report": "ಕಚೇರಿ ಪರಿಶೀಲಿಸಿದೆ",
  "ev.status_override": "ಸ್ಥಿತಿ ಬದಲಾಗಿದೆ",
  "ev.status_changed": "ಸ್ಥಿತಿ ಬದಲಾಗಿದೆ",
  "ev.created": "ಸಮಸ್ಯೆಯಾಗಿ ಸ್ವೀಕರಿಸಲಾಗಿದೆ",
  "ev.assigned": "ಕ್ಷೇತ್ರ ಕಾರ್ಮಿಕರಿಗೆ ನಿಯೋಜಿಸಲಾಗಿದೆ",
  "ev.unassigned": "ನಿಯೋಜನೆ ತೆಗೆದುಹಾಕಲಾಗಿದೆ",
  "ev.start": "ಕೆಲಸ ಆರಂಭವಾಗಿದೆ",
  "ev.blocked": "ಅಡಚಣೆ ತಿಳಿಸಲಾಗಿದೆ",
  "ev.submit_repair": "ದುರಸ್ತಿ ಮುಗಿದಿದೆ, ಪರಿಶೀಲನೆಗೆ ಕಾಯುತ್ತಿದೆ",
  "ev.verify": "ದುರಸ್ತಿ ದೃಢಪಡಿಸಲಾಗಿದೆ",
  "ev.reject": "ಹೆಚ್ಚಿನ ಕೆಲಸಕ್ಕೆ ಹಿಂದಿರುಗಿಸಲಾಗಿದೆ",
  "ev.reopen": "ಮತ್ತೆ ತೆರೆಯಲಾಗಿದೆ",
  "ev.archive": "ಮುಚ್ಚಲಾಗಿದೆ",
};

const dictionaries: Record<Lang, Record<StringKey, string>> = { en, kn };

// Completion checklist items come from the server with English labels; these translate them.
const checklistKn: Record<string, string> = {
  "check.pothole_filled": "ಗುಂಡಿ ತುಂಬಿಸಿ ಗಟ್ಟಿಗೊಳಿಸಲಾಗಿದೆ",
  "check.surface_level": "ಮೇಲ್ಮೈ ಸುತ್ತಲಿನ ರಸ್ತೆಗೆ ಸಮವಾಗಿದೆ",
  "check.drain_cleared": "ಚರಂಡಿ ಅಡಚಣೆ ತೆರವುಗೊಳಿಸಲಾಗಿದೆ",
  "check.water_drained": "ನಿಂತ ನೀರು ಹರಿದುಹೋಗಿದೆ",
  "check.garbage_removed": "ಕಸ ಸಂಗ್ರಹಿಸಿ ತೆಗೆದುಹಾಕಲಾಗಿದೆ",
  "check.area_cleaned": "ಪ್ರದೇಶವನ್ನು ಗುಡಿಸಿ ಸ್ವಚ್ಛಗೊಳಿಸಲಾಗಿದೆ",
  "check.blockage_cleared": "ಅಡಚಣೆ ತೆರವುಗೊಳಿಸಿ ಉಕ್ಕುವಿಕೆ ನಿಂತಿದೆ",
  "check.area_sanitised": "ಪ್ರದೇಶ ತೊಳೆದು ಸ್ವಚ್ಛಗೊಳಿಸಲಾಗಿದೆ",
  "check.light_working": "ದೀಪ ಪರೀಕ್ಷಿಸಲಾಗಿದೆ, ಕೆಲಸ ಮಾಡುತ್ತಿದೆ",
  "check.wiring_enclosed": "ವೈರಿಂಗ್ ಮುಚ್ಚಲಾಗಿದೆ ಮತ್ತು ಸುರಕ್ಷಿತ",
  "check.power_isolated": "ಕೆಲಸಕ್ಕೆ ಮುನ್ನ ವಿದ್ಯುತ್ ಕಡಿತಗೊಳಿಸಲಾಗಿತ್ತು",
  "check.pole_secured": "ಕಂಬ ಮತ್ತೆ ನಿಲ್ಲಿಸಲಾಗಿದೆ ಅಥವಾ ಸುರಕ್ಷಿತವಾಗಿ ತೆಗೆಯಲಾಗಿದೆ",
  "check.no_live_wires": "ತೆರೆದ ವಿದ್ಯುತ್ ತಂತಿಗಳು ಉಳಿದಿಲ್ಲ",
  "check.site_safe": "ಕೆಲಸದ ವೇಳೆ ಸ್ಥಳಕ್ಕೆ ಬ್ಯಾರಿಕೇಡ್ ಹಾಕಲಾಗಿತ್ತು",
  "check.debris_cleared": "ಅವಶೇಷ ಮತ್ತು ಉಳಿದ ಸಾಮಗ್ರಿ ತೆರವುಗೊಳಿಸಲಾಗಿದೆ",
  "check.photos_show_fix": "ಫೋಟೋಗಳಲ್ಲಿ ಮುಗಿದ ಕೆಲಸ ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣುತ್ತದೆ",
};
const extra: Record<Lang, Record<string, string>> = { en: {}, kn: checklistKn };
const STORAGE_KEY = "nagarsaathi.lang";

function initial(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "kn") return saved;
  } catch {
    // Storage blocked.
  }
  return "en";
}

let current: Lang = initial();
const listeners = new Set<() => void>();
if (typeof document !== "undefined") document.documentElement.lang = current;

export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Applies for this visit only.
  }
  document.documentElement.lang = lang;
  listeners.forEach((notify) => notify());
}

export function translate(lang: Lang, key: string, vars?: Record<string, string | number>) {
  const text = extra[lang][key] ?? dictionaries[lang][key as StringKey] ?? en[key as StringKey] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : text;
}

export function useI18n() {
  const lang = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
  const t = useCallback(
    (key: StringKey | (string & {}), vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );
  const locale = lang === "kn" ? "kn-IN" : "en-IN";
  return { lang, setLang, t, locale };
}

/** "3 hours ago", "in 2 days" in the chosen language. */
export function relative(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const diff = (Date.parse(iso) - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [3600, "minute"],
    [86400, "hour"],
    [604800, "day"],
    [2629800, "week"],
    [31557600, "month"],
  ];
  let unit: Intl.RelativeTimeFormatUnit = "year";
  let divisor = 31557600;
  let previous = 1;
  for (const [limit, name] of steps) {
    if (Math.abs(diff) < limit) {
      unit = name;
      divisor = previous;
      break;
    }
    previous = limit;
  }
  return rtf.format(Math.round(diff / divisor), unit);
}

export function formatDistance(metres: number, locale: string): string {
  if (metres < 1000) return `${Math.round(metres).toLocaleString(locale)} m`;
  return `${(metres / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} km`;
}
