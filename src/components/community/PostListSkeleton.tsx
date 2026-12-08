/* Grey stand-ins while posts load, in the shape of the list that's
   coming (post-list.css), so nothing jumps when it arrives. Used by the
   feed and the boards. */

import "./post-list.css";

export default function PostListSkeleton({ count = 4, label = "Loading posts" }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="post-list">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="post-sk-row" aria-hidden="true">
          <span className="post-sk post-sk-avatar" />
          <span className="flex-1 min-w-0">
            <span className="post-sk post-sk-line" style={{ width: "40%" }} />
            <span className="post-sk post-sk-line" style={{ width: "85%", height: 14 }} />
            <span className="post-sk post-sk-line" style={{ width: "70%" }} />
          </span>
        </div>
      ))}
    </div>
  );
}
