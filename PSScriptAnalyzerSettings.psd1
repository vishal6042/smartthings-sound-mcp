@{
  Severity     = @('Error', 'Warning')
  # Both are for commands that people type. These functions are only used inside their own window or test.
  ExcludeRules = @('PSUseShouldProcessForStateChangingFunctions', 'PSUseSingularNouns')
}
