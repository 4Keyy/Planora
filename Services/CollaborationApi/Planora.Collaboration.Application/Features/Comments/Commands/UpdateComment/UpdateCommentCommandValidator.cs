namespace Planora.Collaboration.Application.Features.Comments.Commands.UpdateComment
{
    public sealed class UpdateCommentCommandValidator : AbstractValidator<UpdateCommentCommand>
    {
        public UpdateCommentCommandValidator()
        {
            RuleFor(x => x.TaskId).NotEmpty().WithMessage("TaskId is required");
            RuleFor(x => x.CommentId).NotEmpty().WithMessage("CommentId is required");
            // This command edits only regular user comments now (the task description is edited on
            // the task itself, not here), so the limit matches AddComment and the domain: 2000.
            RuleFor(x => x.Format).Must(format => format is null or Comment.Plain or Comment.MarkdownV1)
                .WithMessage("Unsupported comment format");
            RuleFor(x => x.ExpectedRevision).GreaterThanOrEqualTo(0);
            RuleFor(x => x.Content)
                .NotEmpty().WithMessage("Content cannot be empty")
                .Must(content => content is null || !content.Contains('\0'))
                .WithMessage("Content cannot contain the null character (U+0000)")
                .Must((request, content) => content is null ||
                    (request.Format == Comment.MarkdownV1 ? Comment.NormalizeLineEndings(content) : content).Length <= 2000)
                .WithMessage("Content cannot exceed 2000 characters");
        }
    }
}
