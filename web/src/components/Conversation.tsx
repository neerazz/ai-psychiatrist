export interface ConversationMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
}

export function Conversation({ messages }: { messages: ConversationMessage[] }) {
  return (
    <div className="conversation" aria-live="polite" aria-label="Conversation">
      {messages.length === 0 ? (
        <p className="empty-conversation">When you’re ready, take a breath and begin.</p>
      ) : (
        messages.map((message) => (
          <article className={`message ${message.role}`} key={message.id}>
            <span className="message-author">{message.role === "assistant" ? "Assistant" : "You"}</span>
            <p>{message.text}</p>
          </article>
        ))
      )}
    </div>
  );
}