// An approved group lets its editors try scenarios before anyone else can join.
export function PreviewNote() {
  return (
    <div className="bg-muted/50 rounded-md border px-4 py-3 text-sm">
      This evaluation is in preview mode. Add and publish one evaluation in the group to add
      participants.
    </div>
  )
}
