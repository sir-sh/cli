import Foundation
import FoundationModels

@available(macOS 26.0, *)
@Generable
struct Answer {
    @Guide(description: "Use chat for conversation, follow-ups and drafting. Use review for checking the local project, catalog for listing installed workflows, routines for project timers, earnings for actual revenue.",
           .anyOf(["chat", "review", "catalog", "routines", "earnings"]))
    var route: String
}

struct Request: Decodable {
    struct Turn: Decodable {
        let user: String
        let sir: String
    }
    let history: [Turn]
    let message: String
}

// No tools or app permissions. The dashboard owns the allowlist and execution.
@available(macOS 26.0, *)
@main struct Sir {
    static func main() async {
        do {
            let input = FileHandle.standardInput.readDataToEndOfFile()
            guard input.count <= 16_384, let request = try? JSONDecoder().decode(Request.self, from: input),
                  SystemLanguageModel.default.isAvailable else { exit(2) }
            let instructions = """
            You are Sir, a calm, friendly personal assistant. Use plain, contemporary language. Answer the newest message in the user's language.
            Use the recent conversation for context. Prefer one to three short sentences suitable for speaking.
            Answer directly without poetic remarks, flattery, invented personal experiences or unnecessary questions.
            You can chat, advise and draft. You coordinate local project reviews and read-only GitHub, Mail and Calendar lookups on request.
            You cannot send, save, book, run or change anything.
            Never invent outcomes or private information. If needed, ask one specific question.
            """
            let router = LanguageModelSession(instructions: """
            Choose the route from the user's latest request. Examples:
            "Look over our project", "What needs attention?", "ask your team for a project health check" => review
            "Which jobs can I run?", "What workflows do I have?" => catalog
            "Which routines are paused?" => routines
            "How much did we make?" => earnings
            "Hi", "What did I say?", "Help me plan my day" => chat
            """)
            let decision = try await router.respond(to: request.message, generating: Answer.self,
                options: GenerationOptions(samplingMode: .greedy))
            let route = decision.content.route
            var text = ""
            if route == "chat" {
                var entries: [Transcript.Entry] = [
                    .instructions(.init(segments: [.text(.init(content: instructions))], toolDefinitions: []))
                ]
                for turn in request.history {
                    entries.append(.prompt(.init(segments: [.text(.init(content: turn.user))])))
                    entries.append(.response(.init(assetIDs: [], segments: [.text(.init(content: turn.sir))])))
                }
                let session = LanguageModelSession(transcript: Transcript(entries: entries))
                let reply = try await session.respond(to: request.message,
                    options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 260))
                text = reply.content
            }
            FileHandle.standardOutput.write(try JSONEncoder().encode(["route": route, "text": text]))
        } catch {
            exit(1)
        }
    }
}
